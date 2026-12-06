import { isJidGroup, isLidUser, isPnUser, jidDecode, jidNormalizedUser } from 'baileys';
import Setting from '../../databases/orm/Setting.js';
import config from '../../config.js';
import { resolveLidToJidAsync, registerLidPnMapping } from '../../libs/lid-resolver.js';
import groupCache from '../../libs/groupCache.js';

// Cache untuk deduplikasi event call agar tidak diproses berulang-ulang
const processedCalls = new Set();

/**
 * Menyelesaikan (resolve) LID dan JID nomor telepon secara komprehensif
 */
async function resolveCallerIdentity(rawJid, sock, call) {
    let phoneJid = null;
    let lidJid = null;

    // 1. Ambil nomor telepon langsung dari atribut panggilan WhatsApp jika ada
    if (call?.callerPn) {
        const clean = call.callerPn.replace(/[^0-9]/g, '');
        if (clean) phoneJid = `${clean}@s.whatsapp.net`;
    }

    if (isPnUser(rawJid)) {
        phoneJid = phoneJid || jidNormalizedUser(rawJid);
    } else if (isLidUser(rawJid)) {
        lidJid = jidNormalizedUser(rawJid);
    }

    if (isPnUser(call?.chatId)) {
        phoneJid = phoneJid || jidNormalizedUser(call.chatId);
    } else if (isLidUser(call?.chatId)) {
        lidJid = lidJid || jidNormalizedUser(call.chatId);
    }

    const lidNumber = lidJid ? jidDecode(lidJid)?.user : null;

    // 2. Cek cache lokal & API resmi Baileys signalRepository lidMapping
    if (lidJid && !phoneJid) {
        const resolved = await resolveLidToJidAsync(lidJid, sock);
        if (isPnUser(resolved)) {
            phoneJid = jidNormalizedUser(resolved);
        }
    }

    // 3. Cari dari seluruh metadata grup yang diikuti bot
    if (lidJid && !phoneJid) {
        for (const [, metadata] of groupCache) {
            if (!metadata?.participants) continue;
            const match = metadata.participants.find(p =>
                p.lid === lidJid ||
                p.id === lidJid ||
                (lidNumber && p.lid && jidDecode(p.lid)?.user === lidNumber)
            );
            if (match?.id && isPnUser(match.id)) {
                phoneJid = jidNormalizedUser(match.id);
                break;
            }
        }
    }

    // 4. Daftarkan mapping melalui API resmi Baileys storeLIDPNMappings
    if (phoneJid && lidJid) {
        await registerLidPnMapping(sock, lidJid, phoneJid);
    }

    return { phoneJid, lidJid, rawJid };
}

/**
 * Memblokir nomor pengguna menggunakan updateBlockStatus resmi Baileys
 */
async function executeBlock(sock, { phoneJid, lidJid, rawJid }) {
    if (phoneJid && lidJid) {
        await registerLidPnMapping(sock, lidJid, phoneJid);
    }

    const targets = [...new Set([phoneJid, lidJid, rawJid].filter(Boolean))];
    let isBlocked = false;

    // 1. Gunakan updateBlockStatus standar Baileys v7.1.0 (sudah mendukung LID + pn_jid)
    for (const target of targets) {
        try {
            await sock.updateBlockStatus(target, 'block');
            isBlocked = true;
            break;
        } catch {
            // Coba target berikutnya atau fallback jika mapping belum tersedia
        }
    }

    // 2. Fallback IQ blocklist jika LID belum punya mapping PN di Baileys
    if (!isBlocked) {
        for (const target of targets) {
            try {
                const itemAttrs = { action: 'block', jid: target };
                if (isLidUser(target) && phoneJid) {
                    itemAttrs.pn_jid = phoneJid;
                }
                await sock.query({
                    tag: 'iq',
                    attrs: {
                        xmlns: 'blocklist',
                        to: 's.whatsapp.net',
                        type: 'set'
                    },
                    content: [{ tag: 'item', attrs: itemAttrs }]
                });
                isBlocked = true;
                break;
            } catch {
                // Abaikan
            }
        }
    }

    return isBlocked;
}

export default {
    command: ['anticall'],
    category: 'owner',
    description: 'Mengatur fitur proteksi Anti-Call dan auto-block penelpon ke chat pribadi bot.',
    isOwner: true,

    async execute(sock, m, msgData) {
        const [setting] = await Setting.findOrCreate({
            where: { id: 1 },
            defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
        });

        const arg = msgData.args[0]?.toLowerCase();

        if (arg === 'on' || arg === 'enable' || arg === '1') {
            await setting.update({ is_anticall: true });
            return sock.sendMessage(msgData.remoteJid, {
                text: `Horeee! Fitur *Anti-Call* berhasil diaktifkan! (˶˃ ᵕ ˂˶)\n\n` +
                    `Sekarang siapa pun yang menelpon atau video call ke chat pribadi nomor bot akan otomatis langsung ditolak dan diblokir tanpa chat (kecuali nomor Owner & Bot) (๑>ᴗ<๑)`
            }, { quoted: m });
        }

        if (arg === 'off' || arg === 'disable' || arg === '0') {
            await setting.update({ is_anticall: false });
            return sock.sendMessage(msgData.remoteJid, {
                text: `Selesai! Fitur *Anti-Call* telah dinonaktifkan yaa kak~ (｡T ω T｡)\n\nPanggilan suara & video sekarang diizinkan dan tidak akan diblokir.`
            }, { quoted: m });
        }

        const statusText = setting.is_anticall ? '🟢 *Aktif*' : '🔴 *Nonaktif*';
        const helpText = `╭─「 *PENGATURAN ANTI-CALL* 」\n` +
            `│ *Status saat ini:* ${statusText}\n` +
            `╰─────────────┈\n\n` +
            `*Cara Penggunaan:*\n` +
            `• \`.anticall on\` (Aktifkan proteksi anti-call)\n` +
            `• \`.anticall off\` (Matikan proteksi anti-call)\n` +
            `• \`.enable anticall\` / \`.disable anticall\`\n\n` +
            `_Catatan: Panggilan pribadi akan langsung di-reject dan diblokir seketika tanpa mengirim pesan ke penelpon._ (๑>ᴗ<๑)`;

        return sock.sendMessage(msgData.remoteJid, { text: helpText.trim() }, { quoted: m });
    },

    async onCall(sock, calls) {
        try {
            const [setting] = await Setting.findOrCreate({
                where: { id: 1 },
                defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
            });

            if (!setting || !setting.is_anticall) return;

            const cleanNum = (str) => (str || '').replace(/[^0-9]/g, '');
            const ownerNums = (config.OWNER_NUMBER || '').split(',').map(cleanNum).filter(Boolean);
            const botNum = cleanNum(sock.user?.id) || cleanNum(config.BOT_NUMBER);
            const botLidNum = cleanNum(sock.user?.lid);

            for (const call of calls) {
                if (call.status !== 'offer') continue;

                if (processedCalls.has(call.id)) continue;
                processedCalls.add(call.id);
                setTimeout(() => processedCalls.delete(call.id), 60000);

                if (call.isGroup || isJidGroup(call.from) || isJidGroup(call.chatId)) continue;

                const { phoneJid, lidJid, rawJid } = await resolveCallerIdentity(call.from, sock, call);

                const callerPhoneNum = cleanNum(phoneJid);
                const callerLidNum = cleanNum(lidJid);
                const rawFromNum = cleanNum(rawJid);

                const isExempt = call.fromMe ||
                    ownerNums.some(n => n && (n === callerPhoneNum || n === rawFromNum)) ||
                    botNum === callerPhoneNum ||
                    botNum === rawFromNum ||
                    (botLidNum && (botLidNum === callerLidNum || botLidNum === rawFromNum));

                if (isExempt) continue;

                const callType = call.isVideo ? 'Video Call' : 'Panggilan Suara';

                try {
                    await sock.rejectCall(call.id, call.from);
                    if (call.chatId && call.chatId !== call.from) {
                        await sock.rejectCall(call.id, call.chatId).catch(() => {});
                    }
                } catch (err) {
                    console.error('[Anti-Call] Gagal reject call:', err.message);
                }

                await executeBlock(sock, { phoneJid, lidJid, rawJid });

                const displayNum = callerPhoneNum ? `+${callerPhoneNum}` : (callerLidNum ? `LID:${callerLidNum}` : (call.from || 'Unknown'));
                console.log(`[Anti-Call] 🚫 Berhasil menolak & memblokir penelpon: ${displayNum} (${callType})`);

                try {
                    const ownerTarget = config.OWNER_NUMBER.includes('@') ? config.OWNER_NUMBER : `${config.OWNER_NUMBER}@s.whatsapp.net`;
                    const mentionJids = phoneJid ? [phoneJid] : [];
                    await sock.sendMessage(ownerTarget, {
                        text: `🛡️ *[NOTIFIKASI ANTI-CALL]*\n\n` +
                            `Penelpon otomatis ditolak & diblokir:\n` +
                            `• *Nomor:* ${callerPhoneNum ? `@${callerPhoneNum}` : displayNum}\n` +
                            `• *Tipe:* ${callType}\n` +
                            `• *Waktu:* ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n\n` +
                            `_Panggilan langsung di-reject dan diblokir._`,
                        mentions: mentionJids
                    });
                } catch {
                    // Abaikan jika notifikasi owner gagal
                }
            }
        } catch (error) {
            console.error('Anti-Call Handler Error:', error);
        }
    }
};

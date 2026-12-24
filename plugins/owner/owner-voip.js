import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getCallManager, playAudioInCall, CallStatus, entersState } from '../../libs/voip.js';
import { sendCtaButtons } from '../../libs/baileys-utils.js';

const tmpDir = path.join(process.cwd(), 'tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

function pickCall(map, callId) {
    if (callId && map.has(callId)) return map.get(callId);
    const first = map.values().next();
    return first.done ? null : first.value;
}

export default {
    command: ['voip', 'call', 'calllink'],
    category: 'owner',
    description: 'Mengelola panggilan suara/video WhatsApp, grup call, dan call link via baileys-voip.',
    isOwner: true,

    async execute(sock, m, msgData) {
        const { args, remoteJid, isGroup, commandName, messageContent } = msgData;
        const prefix = messageContent?.[0] || '.';
        const cmd = commandName || 'voip';
        const calls = getCallManager(sock);

        if (!calls) {
            return msgData.reply('Uwaaa VoIP CallManager belum siap nih kak~ (╥﹏╥)');
        }

        // Shortcut: `.calllink [audio|video]`
        const action = cmd === 'calllink' ? 'link' : (args[0] || '').toLowerCase();
        const subArgs = cmd === 'calllink' ? args : args.slice(1);

        if (!action || action === 'help') {
            return msgData.reply(
                `╭─「 *BAILEYS VOIP CONTROL* 」\n` +
                `│ Panggilan suara, video, grup & call link~\n` +
                `╰─────────────┈\n\n` +
                `*Daftar Perintah:*\n` +
                `• \`${prefix}voip status\` — Cek panggilan aktif & berdering\n` +
                `• \`${prefix}voip link [audio|video]\` — Buat WhatsApp Call Link\n` +
                `• \`${prefix}voip preview <url>\` — Lihat info Call Link\n` +
                `• \`${prefix}voip call <@tag/reply/nomor> [video]\` — Telepon 1:1\n` +
                `• \`${prefix}voip group [video]\` — Mulai panggilan di grup ini\n` +
                `• \`${prefix}voip join <url> [video]\` — Gabung ke Call Link\n` +
                `• \`${prefix}voip answer [callId] [video]\` — Angkat panggilan masuk\n` +
                `• \`${prefix}voip reject [callId]\` — Tolak panggilan masuk\n` +
                `• \`${prefix}voip play [callId]\` — Putar audio/VN (reply audio) ke panggilan aktif\n` +
                `• \`${prefix}voip mute [on|off] [callId]\` — Mute/unmute bot di panggilan\n` +
                `• \`${prefix}voip hangup [callId|all]\` — Akhiri panggilan\n\n` +
                `_Powered by baileys-voip v0.1.3~_ (˶˃ ᵕ ˂˶)`
            );
        }

        try {
            if (action === 'status') {
                const activeList = [...calls.active.values()].map(
                    (c, i) => `${i + 1}. \`${c.id}\` | ${c.kind} | status: *${c.state?.status || c.status}*`
                );
                const ringingList = [...calls.ringing.values()].map(
                    (o, i) => `${i + 1}. \`${o.id}\` | dari: \`${o.callerPn || o.caller || o.from}\` (${o.isVideo ? 'Video' : 'Suara'}${o.isGroup ? ', Grup' : ''})`
                );

                return msgData.reply(
                    `╭─「 *STATUS VOIP* 」\n` +
                    `│ Aktif: ${activeList.length} | Berdering: ${ringingList.length}\n` +
                    `╰─────────────┈\n\n` +
                    `*Panggilan Aktif:*\n${activeList.length ? activeList.join('\n') : '_Tidak ada_'}\n\n` +
                    `*Panggilan Masuk (Berdering):*\n${ringingList.length ? ringingList.join('\n') : '_Tidak ada_'} (๑>ᴗ<๑)`
                );
            }

            if (action === 'link') {
                const media = subArgs[0]?.toLowerCase() === 'video' ? 'video' : 'audio';
                const link = await calls.createCallLink(media);
                const linkText =
                    `Horeee! Call Link (${media}) berhasil dibuat kak~ (˶˃ ᵕ ˂˶)\n\n` +
                    `• *URL:* ${link.url}\n` +
                    `• *Token:* \`${link.token}\``;
                return sendCtaButtons(sock, remoteJid, {
                    body: linkText,
                    footer: msgData.config?.BOT_NAME || 'Ryzumi Bot',
                    buttons: [
                        { type: 'cta_copy', text: 'Salin Call Link', code: link.url },
                        { type: 'cta_url', text: 'Buka Call Link', url: link.url }
                    ]
                }, { quoted: m });
            }

            if (action === 'preview') {
                const url = subArgs[0];
                if (!url) {
                    return msgData.reply(`Masukkan URL Call Link-nya dulu yaa kak~ Contoh: \`${prefix}voip preview https://call.whatsapp.com/...\` (｡•́︿•̀｡)`);
                }
                const info = await calls.previewCallLink(url);
                return msgData.reply(
                    `Info Call Link-nya ketemu kak~ (๑>ᴗ<๑)\n\n` +
                    `• *Creator:* \`${info.creator || '-'}\`\n` +
                    `• *Waiting Room:* ${info.hasWaitingRoom ? 'Ya' : 'Tidak'}\n` +
                    `• *Admin:* ${info.isAdmin ? 'Ya' : 'Tidak'}`
                );
            }

            if (action === 'call') {
                const targetJid = msgData.parseTargetJid();
                if (!targetJid) {
                    return msgData.reply(`Tag, reply, atau masukkan nomor target yang mau ditelepon dulu yaa kak~ (｡•́︿•̀｡)`);
                }
                const isVideo = subArgs.some(a => a.toLowerCase() === 'video');
                const call = await calls.place(targetJid, { video: isVideo });
                return msgData.reply(
                    `Sedang memanggil \`${targetJid}\` (${isVideo ? 'Video Call' : 'Panggilan Suara'})~ (˶˃ ᵕ ˂˶)\n` +
                    `• *Call ID:* \`${call.id}\`\n` +
                    `_Gunakan \`${prefix}voip hangup ${call.id}\` untuk mengakhiri._`
                );
            }

            if (action === 'group') {
                if (!isGroup) {
                    return msgData.reply('Perintah ini hanya bisa dipakai di dalam grup yaa kak~ (｡•́︿•̀｡)');
                }
                const isVideo = subArgs.some(a => a.toLowerCase() === 'video');
                const call = await calls.placeGroupCall(remoteJid, { video: isVideo });
                return msgData.reply(
                    `Panggilan grup (${isVideo ? 'Video' : 'Suara'}) berhasil dimulai~ (˶˃ ᵕ ˂˶)\n` +
                    `• *Call ID:* \`${call.id}\``
                );
            }

            if (action === 'join') {
                const url = subArgs[0];
                if (!url) {
                    return msgData.reply(`Masukkan URL Call Link yang mau digabung dulu yaa kak~ (｡•́︿•̀｡)`);
                }
                const isVideo = subArgs.some(a => a.toLowerCase() === 'video');
                const call = await calls.joinCallLink(url, { video: isVideo });
                return msgData.reply(
                    `Berhasil bergabung ke Call Link (${isVideo ? 'Video' : 'Suara'})~ (˶˃ ᵕ ˂˶)\n` +
                    `• *Call ID:* \`${call.id}\`\n` +
                    `• *Status:* ${call.state?.status || call.status}`
                );
            }

            if (action === 'answer') {
                const isVideo = subArgs.some(a => a.toLowerCase() === 'video');
                const callId = subArgs.find(a => a.toLowerCase() !== 'video');
                const offer = pickCall(calls.ringing, callId);
                if (!offer) {
                    return msgData.reply('Tidak ada panggilan masuk yang sedang berdering saat ini kak~ (｡•́︿•̀｡)');
                }
                const call = await offer.accept({ video: isVideo && offer.isVideo });
                await entersState(call, CallStatus.Active, 30_000).catch(() => {});
                return msgData.reply(
                    `Panggilan \`${call.id}\` berhasil diangkat kak~ (˶˃ ᵕ ˂˶)\n` +
                    `• *Status:* ${call.state?.status || call.status}`
                );
            }

            if (action === 'reject') {
                const offer = pickCall(calls.ringing, subArgs[0]);
                if (!offer) {
                    return msgData.reply('Tidak ada panggilan masuk yang sedang berdering saat ini kak~ (｡•́︿•̀｡)');
                }
                await offer.reject();
                return msgData.reply(`Panggilan masuk \`${offer.id}\` berhasil ditolak yaa kak~ (๑>ᴗ<๑)`);
            }

            if (action === 'play') {
                const call = pickCall(calls.active, subArgs[0]);
                if (!call) {
                    return msgData.reply('Tidak ada panggilan aktif untuk memutar audio nih kak~ (｡•́︿•̀｡)');
                }

                const mediaBuffer = await msgData.downloadMedia();
                if (!mediaBuffer || !mediaBuffer.length) {
                    return msgData.reply(`Balas pesan audio/VN dulu yaa kak untuk diputar ke panggilan \`${call.id}\`~ (｡•́︿•̀｡)`);
                }

                const tempFile = path.join(tmpDir, `voip-${randomUUID()}.ogg`);
                fs.writeFileSync(tempFile, mediaBuffer);

                const { player } = playAudioInCall(call, tempFile);
                const cleanup = () => {
                    if (fs.existsSync(tempFile)) fs.unlink(tempFile, () => {});
                };
                player.once('idle', cleanup);
                player.once('error', cleanup);
                setTimeout(cleanup, 10 * 60 * 1000);

                return msgData.reply(`Horeee! Audio sedang diputar ke dalam panggilan \`${call.id}\`~ (˶˃ ᵕ ˂˶)`);
            }

            if (action === 'mute') {
                const flag = (subArgs[0] || 'on').toLowerCase();
                const muted = flag !== 'off' && flag !== 'false' && flag !== '0';
                const call = pickCall(calls.active, subArgs[1]);
                if (!call) {
                    return msgData.reply('Tidak ada panggilan aktif saat ini kak~ (｡•́︿•̀｡)');
                }
                call.setMuted(muted);
                return msgData.reply(`Mikrofon bot pada panggilan \`${call.id}\` sekarang *${muted ? 'di-mute' : 'aktif (unmute)'}* yaa kak~ (๑>ᴗ<๑)`);
            }

            if (action === 'hangup' || action === 'end') {
                const target = subArgs[0];
                if (target === 'all') {
                    const activeCalls = [...calls.active.values()];
                    if (!activeCalls.length) {
                        return msgData.reply('Tidak ada panggilan aktif yang perlu diakhiri kak~ (｡•́︿•̀｡)');
                    }
                    await Promise.allSettled(activeCalls.map(c => c.hangup()));
                    return msgData.reply(`Selesai! ${activeCalls.length} panggilan aktif telah diakhiri yaa kak~ (๑>ᴗ<๑)`);
                }

                const call = pickCall(calls.active, target);
                if (!call) {
                    return msgData.reply('Tidak ada panggilan aktif yang cocok kak~ (｡•́︿•̀｡)');
                }
                await call.hangup();
                return msgData.reply(`Panggilan \`${call.id}\` berhasil diakhiri yaa kak~ (๑>ᴗ<๑)`);
            }

            return msgData.reply(`Perintah \`${action}\` tidak dikenal kak~ Ketik \`${prefix}voip\` untuk melihat panduan yaa (｡•́︿•̀｡)`);
        } catch (error) {
            console.error('Error in owner-voip plugin:', error);
            return msgData.reply(`Waaa gomenasai kak, gagal memproses perintah VoIP: ${error.message || 'Terjadi kesalahan'}.. (｡T ω T｡)`);
        }
    }
};

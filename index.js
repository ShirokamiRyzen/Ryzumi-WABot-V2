import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers, proto } from 'baileys';
import chalk from 'chalk';
import pino from 'pino';
import config from './config.js';
import sequelize from './databases/connector.js';
import qrcode from 'qrcode-terminal';
import botHandler from './middlewares/handler.js';
import { extractMessageData } from './libs/adapter/messageAdapter.js';
import { logMessage } from './libs/console.js';
import fs from 'fs';
import { startCronJobs } from './libs/cronjob.js';
import Group from './databases/orm/Group.js';
import { getGroupMetadata, setGroupMetadata } from './libs/groupCache.js';
import { cacheMessage, getCachedMessage } from './libs/messageCache.js';
import { attachAutoHdMedia } from './libs/baileys-utils.js';
import { attachVoip } from './libs/voip.js';
import Setting from './databases/orm/Setting.js';


// Pastikan inisialisasi database hanya berjalan sekali di luar loop agar tidak memanggil berkali-kali saat reconnect
const startTime = Math.floor(Date.now() / 1000);
let isDbConnected = false;

/**
 * Sinkronisasi semua grup yang diikuti bot ke database secara otomatis.
 * Menggunakan groupFetchAllParticipating untuk menghindari spam request (rate limit).
 */
async function syncGroups(sock) {
    try {
        console.log('⏳ Sedang menyinkronkan data grup ke database...');
        const groups = await sock.groupFetchAllParticipating();
        const groupJids = Object.keys(groups);

        // Populasikan cache segera agar middleware bisa langsung menggunakan data yang ada
        for (const jid of groupJids) {
            setGroupMetadata(jid, groups[jid]);
        }

        let newGroups = 0;
        let updatedGroups = 0;

        for (const jid of groupJids) {
            const groupData = groups[jid];
            const [group, created] = await Group.findOrCreate({
                where: { jid: jid },
                defaults: {
                    name: groupData.subject,
                    is_welcome: false,
                    is_ban: false
                }
            });

            if (created) {
                newGroups++;
            } else if (group.name !== groupData.subject) {
                await group.update({ name: groupData.subject });
                updatedGroups++;
            }
        }

        if (newGroups > 0 || updatedGroups > 0) {
            console.log(`✅ Sinkronisasi grup selesai! (${newGroups} baru, ${updatedGroups} diperbarui)`);
        } else {
            console.log('✅ Data grup sudah sesuai dengan database.');
        }
    } catch (e) {
        console.error('❌ Gagal sinkronisasi grup:', e.message);
    }
}

async function connectToWhatsApp() {
    // Mengecek dan melakukan sinkronisasi database (Auto Migrate layaknya Laravel)
    if (!isDbConnected) {
        try {
            await sequelize.authenticate();
            console.log('✅ Database terhubung!');

            await sequelize.sync({ alter: true });
            console.log('✅ Database berhasil di-synchronize (Migrations selesai).');

            // Inisialisasi Setting default jika belum ada
            await Setting.findOrCreate({
                where: { id: 1 },
                defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
            });

            isDbConnected = true;


            // Inisialisasi jadwal Cron (Reset limit harian dll)
            startCronJobs();
        } catch (error) {
            console.error('❌ Gagal menghubungkan ke database:', error.message);
            return;
        }
    }

    // Fetch latest Baileys-tested WhatsApp Web revision (restored in v7.1.1 with daily protococktail)
    const { version: waVersion, isLatest, error: versionError } = await fetchLatestBaileysVersion().catch(err => {
        console.error('Failed to fetch latest Baileys version:', err);
        return { version: undefined, isLatest: false, error: err };
    });

    if (versionError) {
        console.warn(chalk.yellow(`Failed to fetch latest Baileys version, using fallback: ${versionError.message || versionError}`));
    }

    if (waVersion) {
        const verStr = waVersion.join('.');
        console.log(chalk.cyan(`Using WhatsApp Web version: v${verStr} (${isLatest ? 'latest' : 'fallback'})`));
    }

    // Konfigurasi Session
    const { state, saveCreds } = await useMultiFileAuthState('sessions');

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        version: waVersion,
        browser: Browsers.macOS('Safari'),
        markOnlineOnConnect: true,
        keepAliveIntervalMs: 30000,
        connectTimeoutMs: 60000,
        retryRequestDelayMs: 5000,
        maxMsgRetryCount: 5,
        generateHighQualityLinkPreview: true,
        syncFullHistory: false,
        cachedGroupMetadata: async (jid) => getGroupMetadata(jid),
        getMessage: async (key) => getCachedMessage(key?.id)?.message || undefined,
    });

    // Otomatis kirim pasangan HD (dual-upload) untuk semua gambar & video reguler
    attachAutoHdMedia(sock);

    // Pasang Baileys VoIP CallManager (panggilan suara, video, grup & call link)
    attachVoip(sock);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        // Menampilkan QR
        if (qr) {
            console.log('\nScan QR Code ini menggunakan WhatsApp Anda:');
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'close') {
            const reason = lastDisconnect.error?.output?.statusCode;
            console.log(`Koneksi terputus. Alasan: ${reason}`);

            if (reason === DisconnectReason.loggedOut) {
                console.log('Sesi telah kedaluwarsa atau dilogout. Menghapus session...');
                if (fs.existsSync('sessions')) {
                    fs.rmSync('sessions', { recursive: true, force: true });
                }
                setTimeout(connectToWhatsApp, 2000);
            } else {
                console.log('Mencoba menyambungkan kembali...');
                setTimeout(connectToWhatsApp, 2000);
            }
        } else if (connection === 'open') {
            console.log('✅ Bot berhasil terhubung ke WhatsApp! Sedang menyinkronkan data...');

            // Tunggu sinkronisasi awal maksimal 3 detik agar cache terisi sebelum melayani pesan
            const syncPromise = syncGroups(sock);
            await Promise.race([
                syncPromise,
                new Promise(resolve => setTimeout(resolve, 3000))
            ]);

            console.log('✅ Bot siap digunakan!');
        }
    });

    // Event Handler Pesan Masuk via Middleware
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        // 'notify' = pesan baru saat online, 'append' = pesan offline yang baru masuk setelah bot reconnect
        if (type !== 'notify' && type !== 'append') return;

        for (const m of messages) {
            if (!m.message) continue;

            // Abaikan echo internal dari pasangan HD dual-upload agar tidak duplikat di log
            const assocType = m.message?.messageContextInfo?.messageAssociation?.associationType;
            if (
                assocType === proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD ||
                assocType === proto.MessageAssociation.AssociationType.HD_VIDEO_DUAL_UPLOAD
            ) continue;

            // Simpan pesan ke cache agar media yang di-strip saat reply (seperti view-once) tetap bisa diproses
            cacheMessage(m);

            // Abaikan pesan yang dikirim sebelum bot dinyalakan (menghindari spam command offline)
            const msgTime = m.messageTimestamp ? (typeof m.messageTimestamp === 'number' ? m.messageTimestamp : Number(m.messageTimestamp)) : 0;
            if (msgTime < startTime - 15) continue;

            // Abaikan pesan sistem/dummy messageContextInfo atau senderKeyDistributionMessage agar tidak membebani log
            const msgData = extractMessageData(m, sock);

            // Abaikan pesan sistem/metadata/protokol agar tidak mengganggu log dan eksekusi
            const protocolTypes = ['messageContextInfo', 'senderKeyDistributionMessage', 'protocolMessage', 'peerDataOperationRequestMessage'];
            if (protocolTypes.includes(msgData.messageType)) continue;

            // Jika pesan berasal dari bot sendiri (balasan atau owner ngetik dari nomor bot)
            if (m.key.fromMe) {
                logMessage(sock, msgData);

                // Jika bot ngetik command sendiri, biarkan lanjut ke handler
                if (!msgData.commandName) continue;
            } else {
                logMessage(sock, msgData);
            }

            // Limpahkan pesan masuk ke handler secara paralel agar tidak saling menunggu (non-blocking)
            botHandler(sock, m, msgData).catch(err => console.error('Handler Error:', err));
        }
    });

    // Deteksi Grup Baru secara Real-time
    sock.ev.on('groups.upsert', async (groups) => {
        for (const group of groups) {
            try {
                const [record, created] = await Group.findOrCreate({
                    where: { jid: group.id },
                    defaults: {
                        name: group.subject,
                        is_welcome: false,
                        is_ban: false
                    }
                });
                if (created) {
                    console.log(`✨ Terdeteksi masuk ke grup baru: ${group.subject} (${group.id}) - Berhasil didaftarkan ke database.`);
                }

                // Update Cache Metadata
                const metadata = await sock.groupMetadata(group.id);
                setGroupMetadata(group.id, metadata);
            } catch (e) {
                console.error('❌ Gagal mendaftarkan grup baru dari upsert:', e.message);
            }
        }
    });

    sock.ev.on('group-participants.update', async (update) => {
        const { plugins } = await import('./libs/hot-reload.js');
        for (const plugin of plugins) {
            if (plugin.onParticipantsUpdate) {
                await plugin.onParticipantsUpdate(sock, update);
            }
        }
    });

    // Event Handler Panggilan Masuk (Anti-Call)
    sock.ev.on('call', async (calls) => {
        const { plugins } = await import('./libs/hot-reload.js');
        for (const plugin of plugins) {
            if (plugin.onCall) {
                await plugin.onCall(sock, calls);
            }
        }
    });
}

connectToWhatsApp();
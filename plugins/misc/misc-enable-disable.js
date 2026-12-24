import Setting from '../../databases/orm/Setting.js';
import { sendListMessage } from '../../libs/baileys-utils.js';

const featureDescriptions = {
    welcome: 'Sambutan otomatis member masuk/keluar grup',
    limit: 'Penggunaan limit harian di grup',
    public: 'Akses bot untuk publik (Owner only)',
    register: 'Wajib daftar sebelum memakai bot (Owner only)',
    gconly: 'Bot hanya merespon di dalam grup (Owner only)',
    ai: 'Mode Auto AI untuk chat ini',
    anticall: 'Blokir otomatis penelepon ke bot (Owner only)'
};

export default {
    command: ['enable', 'disable', 'on', 'off'],
    category: 'misc',
    description: 'Mengaktifkan atau menonaktifkan fitur bot',
    async execute(sock, m, msgData, user, group) {
        const availableFeatures = ['welcome', 'limit', 'public', 'register', 'gconly', 'ai', 'anticall'];
        const feature = msgData.args[0]?.toLowerCase();
        const action = msgData.commandName;
        const status = (action === 'enable' || action === 'on');

        if (!feature || !availableFeatures.includes(feature)) {
            let text = `Uwaaa! Kakak mau setting apa? (๑>ᴗ<๑)\n\nPenggunaan: \`.${action} <fitur>\`\n\n*Daftar fitur:* \n`;
            availableFeatures.forEach(f => text += `• ${f}\n`);
            const rows = availableFeatures.map(f => ({
                id: `.${action} ${f}`,
                title: f.toUpperCase(),
                description: featureDescriptions[f] || `Atur fitur ${f}`
            }));
            return sendListMessage(sock, msgData.remoteJid, {
                title: `Pengaturan Fitur (${action.toUpperCase()})`,
                body: text.trim(),
                footer: msgData.config?.BOT_NAME || 'Ryzumi Bot',
                buttonText: 'Pilih Fitur',
                sections: [{ title: 'Daftar Fitur', rows }]
            }, { quoted: m });
        }

        // Fitur Auto AI
        if (feature === 'ai') {
            if (msgData.isGroup) {
                if (!msgData.isAdmin && !user.isOwner && !msgData.fromMe) {
                    return sock.sendMessage(msgData.remoteJid, {
                        text: `Hanya Admin Grup, Owner Bot, atau Bot yang bisa mengatur fitur *Auto AI* di grup ya kak~ (｡T ω T｡)`
                    }, { quoted: m });
                }
                await group.update({ is_autogpt: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Horeee! Fitur *Auto AI* di grup ini sekarang sudah Ryzumi ${status ? 'aktifkan (merespon pesan biasa)' : 'matikan'} yaa~ (˶˃ ᵕ ˂˶)`
                }, { quoted: m });
            } else {
                await user.update({ is_autogpt: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai! Fitur *Auto AI* untuk chat pribadi kakak sekarang sudah Ryzumi ${status ? 'aktifkan (merespon pesan biasa)' : 'matikan'} yaa~ (๑>ᴗ<๑)`
                }, { quoted: m });
            }
        }

        // Fitur khusus Global (Owner Only)
        if (['public', 'register', 'gconly', 'anticall'].includes(feature)) {
            if (!user.isOwner) {
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Maaf ya kak, cuma Owner Ryzumi yang boleh atur fitur *${feature}*~ (｡T ω T｡)`
                }, { quoted: m });
            }

            const [setting] = await Setting.findOrCreate({
                where: { id: 1 },
                defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
            });

            if (feature === 'public') {
                await setting.update({ is_public: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai! Sekarang Ryzumi ${status ? 'bisa diakses semua orang' : 'hanya merespon Owner (Mode Maintenance)'} yaa~ (˶˃ ᵕ ˂˶)`
                }, { quoted: m });
            } else if (feature === 'register') {
                await setting.update({ is_register: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai! Fitur *registrasi* sekarang sudah Ryzumi ${status ? 'aktifkan (wajib daftar)' : 'matikan (semua bebas akses)'} yaa~ (๑>ᴗ<๑)`
                }, { quoted: m });
            } else if (feature === 'gconly') {
                await setting.update({ is_gconly: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai! Mode *Group Only* sekarang sudah Ryzumi ${status ? 'aktifkan (hanya merespon di grup)' : 'matikan (merespon di grup & private)'} yaa~ (๑>ᴗ<๑)`
                }, { quoted: m });
            } else if (feature === 'anticall') {
                await setting.update({ is_anticall: status });
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai! Fitur *Anti-Call* sekarang sudah Ryzumi ${status ? 'aktifkan (siapa pun yang menelpon atau video call ke chat pribadi bot akan otomatis diblokir)' : 'matikan (panggilan diizinkan)'} yaa~ (˶˃ ᵕ ˂˶)`
                }, { quoted: m });
            }
        }

        // Fitur khusus Grup (Admin Only)
        if (['welcome', 'limit'].includes(feature)) {
            if (!msgData.isGroup) {
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Aduuh! Fitur *${feature}* cuma bisa dipake di dalam grup aja kak~ (｡T ω T｡)`
                }, { quoted: m });
            }

            if (!msgData.isAdmin && !user.isOwner) {
                return sock.sendMessage(msgData.remoteJid, {
                    text: `Hanya admin grup yang bisa mengatur fitur *${feature}* ya kak~ (｡T ω T｡)`
                }, { quoted: m });
            }

            if (feature === 'welcome') {
                await group.update({ is_welcome: status });
                await sock.sendMessage(msgData.remoteJid, {
                    text: `Horeee! Fitur *welcome* sekarang sudah Ryzumi ${status ? 'aktifkan' : 'matikan'} buat grup ini yaa~ (˶˃ ᵕ ˂˶)`
                }, { quoted: m });
            } else if (feature === 'limit') {
                await group.update({ is_limited: status });
                await sock.sendMessage(msgData.remoteJid, {
                    text: `Selesai kak! Sekarang fitur *limit* di grup ini sudah ${status ? 'aktif' : 'mati'}~ ${status ? 'Sekarang setiap command bakal ngurangin limit lagi yaa.. (｡T ω T｡)' : 'Horeee! Sekarang kakak bebas pakai command apa aja tanpa limit! (๑>ᴗ<๑)'}`
                }, { quoted: m });
            }
        }
    }
};

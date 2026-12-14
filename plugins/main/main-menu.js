import moment from 'moment-timezone';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import config from '../../config.js';

let cachedBanner = null;
let cachedBannerSource = null;

async function getMenuBanner() {
    const source = config.RYZUMI_BANNER;
    if (!source) return null;
    if (cachedBanner && cachedBannerSource === source) return cachedBanner;

    try {
        if (source.startsWith('http://') || source.startsWith('https://')) {
            const res = await axios.get(source, { responseType: 'arraybuffer' });
            cachedBanner = Buffer.from(res.data);
        } else {
            const filePath = path.resolve(process.cwd(), source);
            cachedBanner = await fs.promises.readFile(filePath);
        }
        cachedBannerSource = source;
        return cachedBanner;
    } catch (e) {
        console.error('Failed to load menu banner:', e?.message || e);
        return null;
    }
}

function capitalize(str) {
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function buildCategoryRows(categories, excludeCategory = null) {
    return Object.keys(categories)
        .sort()
        .filter(cat => cat !== excludeCategory)
        .map(cat => {
            const uniqueCount = new Set(categories[cat].map(p => p.cmd)).size;
            return {
                id: `.menu ${cat}`,
                title: `Menu ${capitalize(cat)}`,
                description: `${uniqueCount} perintah tersedia`
            };
        });
}

export default {
    command: ['menu', 'help'],
    category: 'main',
    description: 'Menampilkan daftar menu bot interaktif dengan tombol list kategori.',
    async execute(sock, m, msgData, user, group, plugins) {
        const name = user.name || msgData.pushName || 'Kakak manis';
        const jid = msgData.senderJid.split('@')[0];
        const premium = user.isOwner ? 'Dev' : (user.is_premium ? 'Premium VIP' : 'Gratis');
        const limit = user.isOwner || (group && !group.is_limited) ? 'Unlimited' : user.limit;
        const time = moment.tz('Asia/Jakarta').format('HH:mm:ss');
        const date = moment.tz('Asia/Jakarta').format('DD MMMM YYYY');
        const arg = msgData.args[0]?.toLowerCase();

        const hour = moment.tz('Asia/Jakarta').hour();
        let greeting = 'Konbanwa';
        if (hour >= 4 && hour < 11) greeting = 'Ohayou';
        else if (hour >= 11 && hour < 15) greeting = 'Konichiwa';
        else if (hour >= 15 && hour < 19) greeting = 'Konbanwa';

        const categories = {};
        let totalCommands = 0;
        for (const plugin of plugins) {
            if (!plugin.command?.length) continue;
            const cat = plugin.category?.toLowerCase() || 'lainnya';
            if (!categories[cat]) categories[cat] = [];
            categories[cat].push({
                cmd: plugin.command[0],
                description: plugin.description || ''
            });
            totalCommands++;
        }

        const totalCategories = Object.keys(categories).length;

        let menuText = `${greeting} ${name}~! (˶˃ ᵕ ˂˶)\n`;
        menuText += `Aku ${config.BOT_NAME || 'Ryzumi-Bot'}, asisten pribadi kakak~\n\n`;

        menuText += `╭─「 *STATUS KAKAK* 」\n`;
        menuText += `│ *Nama:* ${name}\n`;
        menuText += `│ *Nomor:* ${jid}\n`;
        menuText += `│ *Status:* ${premium}\n`;
        menuText += `│ *Limit:* ${limit}\n`;
        menuText += `╰─────────────┈\n\n`;

        menuText += `╭─「 *INFO BOT* 」\n`;
        menuText += `│ *Tanggal:* ${date}\n`;
        menuText += `│ *Waktu:* ${time} WIB\n`;
        menuText += `│ *Total:* ${totalCommands} fitur (${totalCategories} kategori)\n`;
        menuText += `╰─────────────┈\n\n`;

        let buttonText = 'Buka Daftar Menu';
        let sections = [];

        if (!arg) {
            menuText += `Tekan tombol *${buttonText}* di bawah untuk memilih kategori menu yang kakak mau yaa~ (๑>ᴗ<๑)`;
            sections = [
                {
                    title: 'Menu Cepat',
                    rows: [
                        { id: '.menu all', title: 'Semua Menu', description: `Tampilkan seluruh ${totalCommands} perintah bot` },
                        { id: '.ping', title: 'Cek Ping', description: 'Cek kecepatan respons bot' }
                    ]
                },
                {
                    title: 'Kategori Menu',
                    rows: buildCategoryRows(categories)
                }
            ];
        } else if (arg === 'all') {
            for (const [cat, items] of Object.entries(categories).sort()) {
                menuText += `୨୧ [ *${capitalize(cat)}* ] ୨୧\n`;
                const uniqueCmds = [...new Set(items.map(i => i.cmd))];
                for (const cmd of uniqueCmds) {
                    menuText += `  • .${cmd}\n`;
                }
                menuText += '\n';
            }
            menuText += `*Note:* Gunakan bot dengan bijak yaa kak~ (๑>ᴗ<๑)`;
            buttonText = 'Pilih Kategori';
            sections = [
                {
                    title: 'Navigasi',
                    rows: [
                        { id: '.menu', title: 'Menu Utama', description: 'Kembali ke tampilan ringkas menu' }
                    ]
                },
                {
                    title: 'Filter Per Kategori',
                    rows: buildCategoryRows(categories)
                }
            ];
        } else if (categories[arg]) {
            const catName = capitalize(arg);
            menuText += `୨୧ [ *${catName}* ] ୨୧\n`;
            const seen = new Set();
            for (const item of categories[arg]) {
                if (seen.has(item.cmd)) continue;
                seen.add(item.cmd);
                menuText += `  • \`.${item.cmd}\`\n`;
            }
            menuText += `\n*Note:* Pilih kategori lain lewat tombol di bawah yaa kak~ (๑>ᴗ<๑)`;
            buttonText = 'Ganti Kategori';
            sections = [
                {
                    title: 'Navigasi',
                    rows: [
                        { id: '.menu', title: 'Menu Utama', description: 'Kembali ke daftar utama' },
                        { id: '.menu all', title: 'Semua Menu', description: `Tampilkan seluruh ${totalCommands} perintah` }
                    ]
                },
                {
                    title: 'Kategori Lainnya',
                    rows: buildCategoryRows(categories, arg)
                }
            ];
        } else {
            menuText += `Aduuh! Kategori *${arg}* nggak Ryzumi temukan kak.. (｡T ω T｡)\n\nPilih kategori yang tersedia lewat tombol di bawah yaa~`;
            buttonText = 'Pilih Kategori';
            sections = [
                {
                    title: 'Kategori Tersedia',
                    rows: buildCategoryRows(categories)
                }
            ];
        }

        const fkon = {
            key: {
                fromMe: false,
                participant: `${jid}@s.whatsapp.net`,
                remoteJid: msgData.remoteJid
            },
            message: {
                contactMessage: {
                    displayName: name,
                    vcard: `BEGIN:VCARD\nVERSION:3.0\nN:;${name};;;\nFN:${name}\nitem1.TEL;waid=${jid}:${jid}\nitem1.X-ABLabel:Ponsel\nEND:VCARD`,
                    verified: true
                }
            }
        };

        const imageBuffer = await getMenuBanner();
        const contextInfo = {
            mentionedJid: [msgData.senderJid],
            ...(imageBuffer ? {
                externalAdReply: {
                    title: config.BOT_NAME || 'Ryzumi Starlette',
                    body: 'Haloo, Apa Kabar Kak? 🌸✨',
                    thumbnail: imageBuffer,
                    sourceUrl: config.SOC_GITHUB || '',
                    mediaType: 1,
                    renderLargerThumbnail: true
                }
            } : {})
        };

        const footerText = config.SOC_GITHUB
            ? `${config.BOT_NAME || 'Ryzumi Bot'} • ${config.SOC_GITHUB}`
            : (config.BOT_NAME || 'Ryzumi Bot');

        try {
            await sock.sendMessage(
                msgData.remoteJid,
                {
                    list: {
                        title: config.BOT_NAME || 'Ryzumi Starlette',
                        body: menuText.trim(),
                        footer: footerText,
                        buttonText,
                        sections
                    },
                    contextInfo
                },
                { quoted: fkon }
            );
        } catch (err) {
            console.warn('[Menu] Gagal mengirim listMessage, fallback ke teks:', err?.message || err);
            await sock.sendMessage(
                msgData.remoteJid,
                {
                    text: menuText.trim() + (config.SOC_GITHUB ? `\n\n${config.SOC_GITHUB}` : ''),
                    contextInfo
                },
                { quoted: fkon }
            );
        }
    }
};

import moment from 'moment-timezone';
import config from '../../config.js';
import { sendListMessage } from '../../libs/baileys-utils.js';

const MAX_LIST_ROWS = 10;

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

function buildPaginatedCategorySections(categories, {
    excludeCategory = null,
    page = 1,
    topSectionTitle = 'Menu Cepat',
    topRows = [],
    categorySectionTitle = 'Kategori Menu',
    pageCmdPrefix = '.menu page'
} = {}) {
    const allCatRows = buildCategoryRows(categories, excludeCategory);
    const currentPage = Math.max(1, Number(page) || 1);

    const buildPage = (pageNum) => {
        const activeTop = pageNum === 1 ? topRows : [];
        const hasPrev = pageNum > 1;
        const baseReserved = activeTop.length + (hasPrev ? 1 : 0);

        let start = 0;
        for (let p = 1; p < pageNum; p++) {
            const pTop = p === 1 ? topRows.length : 0;
            const pPrev = p > 1 ? 1 : 0;
            const pSpaceWithNext = MAX_LIST_ROWS - pTop - pPrev - 1;
            start += Math.max(1, pSpaceWithNext);
        }

        const remaining = allCatRows.length - start;
        const maxWithoutNext = MAX_LIST_ROWS - baseReserved;
        const needsNext = remaining > maxWithoutNext;
        const take = Math.max(0, needsNext ? maxWithoutNext - 1 : remaining);
        const pageCatRows = allCatRows.slice(start, start + take);

        const sections = [];
        if (activeTop.length) {
            sections.push({ title: topSectionTitle, rows: activeTop });
        }
        if (pageCatRows.length) {
            sections.push({ title: categorySectionTitle, rows: pageCatRows });
        }

        const navRows = [];
        if (hasPrev) {
            const prevId = pageNum === 2 && pageCmdPrefix === '.menu page'
                ? '.menu'
                : `${pageCmdPrefix} ${pageNum - 1}`;
            navRows.push({
                id: prevId,
                title: 'Halaman Sebelumnya',
                description: `Kembali ke halaman ${pageNum - 1}`
            });
        }
        if (needsNext) {
            navRows.push({
                id: `${pageCmdPrefix} ${pageNum + 1}`,
                title: 'Halaman Berikutnya',
                description: `Lihat kategori lainnya (hal. ${pageNum + 1})`
            });
        }
        if (navRows.length) {
            sections.push({ title: 'Halaman', rows: navRows });
        }

        return sections;
    };

    return buildPage(currentPage);
}

export default {
    command: ['menu', 'help'],
    category: 'main',
    description: 'Menampilkan daftar menu bot interaktif dengan tombol list kategori.',
    async execute(sock, m, msgData, user, group, plugins) {
        const name = user.name || msgData.pushName || 'Kakak manis';
        const jid = msgData.senderJid.split('@')[0];
        const premium = user.isOwner ? 'Dev 🛠️' : (user.is_premium ? 'Premium VIP 💎' : 'Gratis 🌸');
        const limit = user.isOwner || (group && !group.is_limited) ? 'Unlimited ✨' : user.limit;
        const time = moment.tz('Asia/Jakarta').format('HH:mm:ss');
        const date = moment.tz('Asia/Jakarta').format('DD MMMM YYYY');

        const rawArg0 = msgData.args[0]?.toLowerCase();
        const rawArg1 = msgData.args[1]?.toLowerCase();
        const rawArg2 = msgData.args[2]?.toLowerCase();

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
        menuText += `Aku ${config.BOT_NAME || 'Ryzumi-Bot'}, asisten pribadi kakak~ 🌸✨\n\n`;

        menuText += `╭─「 *STATUS KAKAK* 」\n`;
        menuText += `│ 👤 *Nama:* ${name}\n`;
        menuText += `│ 📱 *Nomor:* ${jid}\n`;
        menuText += `│ 💎 *Status:* ${premium}\n`;
        menuText += `│ 🎫 *Limit:* ${limit}\n`;
        menuText += `╰─────────────┈\n\n`;

        menuText += `╭─「 *INFO BOT* 」\n`;
        menuText += `│ 📅 *Tanggal:* ${date}\n`;
        menuText += `│ ⏰ *Waktu:* ${time} WIB\n`;
        menuText += `│ ✨ *Total:* ${totalCommands} fitur (${totalCategories} kategori)\n`;
        menuText += `╰─────────────┈\n\n`;

        let buttonText = 'Buka Daftar Menu';
        let sections = [];

        if (!rawArg0 || rawArg0 === 'page') {
            const page = rawArg0 === 'page' ? (parseInt(rawArg1, 10) || 1) : 1;
            menuText += `Tekan tombol *${buttonText}* di bawah untuk memilih kategori menu yang kakak mau yaa~ (๑>ᴗ<๑)`;
            sections = buildPaginatedCategorySections(categories, {
                page,
                topSectionTitle: 'Menu Cepat',
                topRows: [
                    { id: '.menu all', title: 'Semua Menu', description: `Tampilkan seluruh ${totalCommands} perintah bot` },
                    { id: '.ping', title: 'Cek Ping', description: 'Cek kecepatan respons bot' }
                ],
                categorySectionTitle: 'Kategori Menu',
                pageCmdPrefix: '.menu page'
            });
        } else if (rawArg0 === 'all') {
            const page = rawArg1 === 'page' ? (parseInt(rawArg2, 10) || 1) : (parseInt(rawArg1, 10) || 1);
            for (const [cat, items] of Object.entries(categories).sort()) {
                menuText += `୨୧ [ *${capitalize(cat)}* ] ୨୧\n`;
                const uniqueCmds = [...new Set(items.map(i => i.cmd))];
                for (const cmd of uniqueCmds) {
                    menuText += `  🌸 .${cmd}\n`;
                }
                menuText += '\n';
            }
            menuText += `*Note:* Gunakan bot dengan bijak yaa kak~ (๑>ᴗ<๑)`;
            buttonText = 'Pilih Kategori';
            sections = buildPaginatedCategorySections(categories, {
                page,
                topSectionTitle: 'Navigasi',
                topRows: [
                    { id: '.menu', title: 'Menu Utama', description: 'Kembali ke tampilan ringkas menu' }
                ],
                categorySectionTitle: 'Filter Per Kategori',
                pageCmdPrefix: '.menu all'
            });
        } else if (categories[rawArg0]) {
            const page = rawArg1 === 'page' ? (parseInt(rawArg2, 10) || 1) : 1;
            const catName = capitalize(rawArg0);
            menuText += `୨୧ [ *${catName}* ] ୨୧\n`;
            const seen = new Set();
            for (const item of categories[rawArg0]) {
                if (seen.has(item.cmd)) continue;
                seen.add(item.cmd);
                menuText += `  🌸 .${item.cmd}\n`;
            }
            menuText += `\n*Note:* Pilih kategori lain lewat tombol di bawah yaa kak~ (๑>ᴗ<๑)`;
            buttonText = 'Ganti Kategori';
            sections = buildPaginatedCategorySections(categories, {
                excludeCategory: rawArg0,
                page,
                topSectionTitle: 'Navigasi',
                topRows: [
                    { id: '.menu', title: 'Menu Utama', description: 'Kembali ke daftar utama' },
                    { id: '.menu all', title: 'Semua Menu', description: `Tampilkan seluruh ${totalCommands} perintah` }
                ],
                categorySectionTitle: 'Kategori Lainnya',
                pageCmdPrefix: `.menu ${rawArg0} page`
            });
        } else {
            menuText += `Aduuh! Kategori *${rawArg0}* nggak Ryzumi temukan kak.. (｡T ω T｡)\n\nPilih kategori yang tersedia lewat tombol di bawah yaa~`;
            buttonText = 'Pilih Kategori';
            sections = buildPaginatedCategorySections(categories, {
                page: 1,
                categorySectionTitle: 'Kategori Tersedia',
                pageCmdPrefix: '.menu page'
            });
        }

        const footerText = config.SOC_GITHUB
            ? `${config.BOT_NAME || 'Ryzumi Bot'} • ${config.SOC_GITHUB}`
            : (config.BOT_NAME || 'Ryzumi Bot');

        await sendListMessage(
            sock,
            msgData.remoteJid,
            {
                title: config.BOT_NAME || 'Ryzumi Starlette',
                body: menuText.trim(),
                footer: footerText,
                buttonText,
                sections,
                mentions: [msgData.senderJid]
            },
            { quoted: m }
        );
    }
};

import { sendCtaButtons } from '../../libs/baileys-utils.js';

const plugin = {
    command: ['gc-link'],
    category: 'group',
    description: 'Mengambil link undangan grup.',
    isGroup: true,
    isBotAdmin: true,
    execute: async (sock, m, msgData) => {
        try {
            const code = await sock.groupInviteCode(msgData.remoteJid);
            const inviteUrl = `https://chat.whatsapp.net/${code}`;
            const response = `Ini link grupnya, Kakak~ (๑>ᴗ<๑)\n\n${inviteUrl}`;
            await sendCtaButtons(sock, msgData.remoteJid, {
                body: response,
                footer: msgData.config?.BOT_NAME || 'Ryzumi Bot',
                buttons: [
                    { type: 'cta_copy', text: 'Salin Link Grup', code: inviteUrl },
                    { type: 'cta_url', text: 'Buka Link Grup', url: inviteUrl }
                ]
            }, { quoted: m });
        } catch (error) {
            console.error(error);
            await msgData.reply('Aduhh, Ryzumi gagal ambil link grupnya... Gomen ne~ (╥﹏╥)');
        }
    }
};

export default plugin;

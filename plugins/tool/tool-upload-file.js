import { ryzumiCDN } from '../../libs/uploader.js';

export default {
    command: ['upload', 'cdn', 'tourl'],
    category: 'tool',
    isRegistered: true,
    limit: 1,
    description: 'Mengunggah berkas ke Ryzumi CDN untuk mendapatkan tautan (URL).',
    async execute(sock, m, msgData) {
        const buffer = await msgData.downloadMedia();

        if (!buffer) {
            return sock.sendMessage(msgData.remoteJid, {
                text: `Kakak manis~ (˶˃ ᵕ ˂˶) Kirim atau balas berkas apa saja (gambar/video/audio/dokumen/stiker) dengan perintah *.upload* biar Ryzumi buatkan link-nya yaa! (๑>ᴗ<๑)`
            }, { quoted: m });
        }

        console.log(`[Upload Tool] Downloaded media buffer length: ${buffer.length} bytes`);

        await sock.sendMessage(msgData.remoteJid, { react: { text: '⏳', key: m.key } });

        try {
            const result = await ryzumiCDN(msgData.fileName ? { buffer, originalname: msgData.fileName } : buffer);
            await sock.sendMessage(msgData.remoteJid, { react: { text: '✅', key: m.key } });

            const responseText = `Horeee~! Berkas kakak sudah berhasil diunggah~! (˶˃ ᵕ ˂˶)\n\n` +
                `*Link:* ${result.url}\n` +
                `*Nama:* ${result.filename || 'ryzumi-temp'}\n` +
                `*Ukuran:* ${result.size || 'Misterius'} bytes (๑>ᴗ<๑)`;

            try {
                await sock.sendMessage(msgData.remoteJid, {
                    interactive: {
                        body: responseText,
                        footer: msgData.config?.BOT_NAME || 'Ryzumi Bot',
                        nativeFlow: {
                            buttons: [
                                {
                                    type: 'cta_copy',
                                    text: 'Salin URL',
                                    code: result.url
                                },
                                {
                                    type: 'cta_url',
                                    text: 'Buka URL',
                                    url: result.url
                                }
                            ]
                        }
                    }
                }, { quoted: m });
            } catch {
                await sock.sendMessage(msgData.remoteJid, { text: responseText }, { quoted: m });
            }

        } catch (error) {
            console.error('Upload Tool Error:', error);
            await sock.sendMessage(msgData.remoteJid, { react: { text: '❌', key: m.key } });
            await sock.sendMessage(msgData.remoteJid, {
                text: `Aduuh gawat! Ryzumi gagal mengunggah berkasnya kak: ${error.message}.. (╥﹏╥)`
            }, { quoted: m });
        }
    }
};

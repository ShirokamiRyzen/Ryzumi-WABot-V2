import axios from 'axios';
import { downloadContentFromMessage, toBuffer } from 'baileys';
import { webp2mp4 } from '../../libs/webp2mp4.js';
import { isAnimatedWebP, mergeVideoAudio, staticStickerAudioToMp4 } from '../../libs/sticker/sticker.js';

export default {
  command: ['tovideo', 'tovid'],
  category: 'sticker',
  isRegistered: true,
  limit: true,
  description: 'Mengubah stiker (animasi/audio) menjadi video beserta suaranya (tovideo/tovid).',
  async execute(sock, m, msgData) {
    // Memastikan yang dibalas adalah stiker
    if (!msgData.isQuoted || msgData.quotedType !== 'stickerMessage') {
      return sock.sendMessage(msgData.remoteJid, {
        text: 'Kakak, tolong balas stiker yang mau diubah jadi video dong~ (˶˃ ᵕ ˂˶)'
      }, { quoted: m });
    }

    await msgData.react('⏳');

    try {
      const stickerAudioMsg = msgData.quotedMsg?.stickerMessage?.audioMessage;
      const hasStickerAudio = Boolean(stickerAudioMsg && (stickerAudioMsg.url || stickerAudioMsg.directPath));

      // Unduh stiker (dan audio jika stiker bersuara) secara paralel
      const [buffer, audioBuffer] = await Promise.all([
        msgData.downloadMedia(),
        hasStickerAudio
          ? downloadContentFromMessage(stickerAudioMsg, 'audio').then(toBuffer)
          : Promise.resolve(null)
      ]);
      if (!buffer) throw new Error('Gagal mengunduh stikernya kak.. (╥﹏╥)');

      const hasAudio = Boolean(audioBuffer && audioBuffer.length > 0);
      let finalBuffer;

      if (!isAnimatedWebP(buffer) && hasAudio) {
        finalBuffer = await staticStickerAudioToMp4(buffer, audioBuffer);
      } else {
        const resultUrl = await webp2mp4(buffer);
        if (!resultUrl) {
          throw new Error('Gagal mengonversi stiker. Mungkin stikernya terlalu besar atau ada masalah di server EZGIF.. (╥﹏╥)');
        }

        const res = await axios.get(resultUrl, { responseType: 'arraybuffer', timeout: 30000 });
        const videoBuffer = Buffer.from(res.data);
        finalBuffer = hasAudio
          ? await mergeVideoAudio(videoBuffer, audioBuffer)
          : videoBuffer;
      }

      await sock.sendMessage(msgData.remoteJid, {
        video: finalBuffer,
        caption: hasAudio
          ? 'Ini videonya lengkap sama suaranya kak, sudah jadi~! (๑>ᴗ<๑)'
          : 'Ini videonya kak, sudah jadi~! (๑>ᴗ<๑)',
        mimetype: 'video/mp4'
      }, { quoted: m });

      await msgData.react('✅');
    } catch (error) {
      console.error('Sticker to Video Error:', error);
      await msgData.react('❌');
      await sock.sendMessage(msgData.remoteJid, {
        text: `Maafin aku ya kak, gagal ngubah stikernya jadi video: ${error.message}.. (｡T ω T｡)`
      }, { quoted: m });
    }
  }
};

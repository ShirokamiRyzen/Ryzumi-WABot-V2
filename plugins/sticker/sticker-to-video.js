import axios from 'axios';
import { downloadContentFromMessage, toBuffer } from 'baileys';
import { webp2mp4 } from '../../libs/webp2mp4.js';
import { fetchQuotedStickerAudio } from '../../libs/baileys-utils.js';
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
      // Ambil metadata audio stiker (termasuk fallback on-demand ke HP utama untuk stiker lama yang belum di-cache)
      const audioMsgPromise = fetchQuotedStickerAudio(sock, m, msgData);

      const buffer = await msgData.downloadMedia();
      if (!buffer) throw new Error('Gagal mengunduh stikernya kak.. (╥﹏╥)');

      let finalBuffer;
      let hasAudio = false;

      if (!isAnimatedWebP(buffer)) {
        const stickerAudioMsg = await audioMsgPromise;
        if (!stickerAudioMsg) {
          throw new Error('Stiker ini bukan stiker animasi dan tidak punya suara kak, jadi nggak bisa dijadikan video.. (╥﹏╥)');
        }

        const audioBuffer = await downloadContentFromMessage(stickerAudioMsg, 'audio').then(toBuffer);
        if (!audioBuffer?.length) {
          throw new Error('Gagal mengunduh suara stikernya kak.. (╥﹏╥)');
        }

        hasAudio = true;
        finalBuffer = await staticStickerAudioToMp4(buffer, audioBuffer);
      } else {
        const [resultUrl, stickerAudioMsg] = await Promise.all([
          webp2mp4(buffer),
          audioMsgPromise
        ]);
        if (!resultUrl) {
          throw new Error('Gagal mengonversi stiker. Mungkin stikernya terlalu besar atau ada masalah di server EZGIF.. (╥﹏╥)');
        }

        const [res, audioBuffer] = await Promise.all([
          axios.get(resultUrl, { responseType: 'arraybuffer', timeout: 30000 }),
          stickerAudioMsg
            ? downloadContentFromMessage(stickerAudioMsg, 'audio').then(toBuffer)
            : Promise.resolve(null)
        ]);

        const videoBuffer = Buffer.from(res.data);
        hasAudio = Boolean(audioBuffer && audioBuffer.length > 0);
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

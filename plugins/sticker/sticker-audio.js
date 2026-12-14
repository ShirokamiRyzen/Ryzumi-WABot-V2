import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import { downloadContentFromMessage, toBuffer } from 'baileys';
import { imageToWebp, videoToWebp, writeExif, formatStickerAuthor } from '../../libs/sticker/sticker.js';
import { sendSoundSticker } from '../../libs/baileys-utils.js';

const execFileAsync = promisify(execFile);
const tmpDir = path.join(process.cwd(), 'tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

const MAX_SOUND_BYTES = 1_000_000;
const MAX_SOUND_SECONDS = 30;

function isWebP(buffer) {
    return buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP';
}

function isAnimatedWebP(buffer) {
    if (!isWebP(buffer)) return false;

    let offset = 12;
    while (offset < buffer.length - 8) {
        const chunk = buffer.toString('ascii', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);

        if (chunk === 'VP8X' && (buffer[offset + 8] & 0x02)) return true;
        if (chunk === 'ANIM' || chunk === 'ANMF') return true;

        offset += 8 + size + (size % 2);
    }
    return false;
}

async function downloadMessageBuffer(targetMsg, targetType) {
    if (!targetMsg || !targetType) return null;
    const mediaType = targetType.replace('Message', '');
    const stream = await downloadContentFromMessage(
        targetMsg[targetType] || targetMsg,
        mediaType === 'sticker' ? 'image' : mediaType
    );

    return await toBuffer(stream);
}

async function visualToStickerBuffer(buffer, mime, type, exifData) {
    if ((/webp|sticker/i.test(mime) || type === 'stickerMessage') && isWebP(buffer)) {
        return await writeExif(buffer, exifData);
    }

    const isVideoLike = /video|gif/i.test(mime) || type === 'videoMessage';
    const webpBuffer = isVideoLike ? await videoToWebp(buffer) : await imageToWebp(buffer);
    return await writeExif(webpBuffer, exifData);
}

async function toOggOpus(buffer, tempFiles) {
    const inputFile = path.join(tmpDir, `${randomUUID()}.bin`);
    const outputFile = path.join(tmpDir, `${randomUUID()}.ogg`);
    fs.writeFileSync(inputFile, buffer);
    tempFiles.push(inputFile, outputFile);

    try {
        await execFileAsync('ffmpeg', [
            '-y',
            '-loglevel', 'error',
            '-err_detect', 'ignore_err',
            '-fflags', '+discardcorrupt',
            '-i', inputFile,
            '-vn',
            '-t', String(MAX_SOUND_SECONDS),
            '-ar', '16000',
            '-ac', '1',
            '-c:a', 'libopus',
            '-b:a', '32k',
            '-vbr', 'on',
            '-compression_level', '10',
            '-frame_duration', '20',
            '-application', 'voip',
            '-avoid_negative_ts', 'make_zero',
            '-map_metadata', '-1',
            '-f', 'ogg',
            outputFile
        ]);
    } catch (err) {
        const stderr = err.stderr || err.message || '';
        if (/does not contain any stream|Output file #0 does not contain/i.test(stderr)) {
            throw new Error('NO_AUDIO_STREAM');
        }
        throw err;
    }

    const oggBuffer = fs.readFileSync(outputFile);
    if (oggBuffer.length > MAX_SOUND_BYTES) {
        throw new Error('AUDIO_TOO_LARGE');
    }

    return oggBuffer;
}

export default {
    command: ['sa', 'stickeraudio', 'saudio', 'stikeraudio'],
    category: 'sticker',
    isRegistered: true,
    description: 'Membuat stiker WhatsApp bersuara (audio sticker) resmi Baileys v7.2.2 dari video bersuara atau gabungan gambar/stiker/video dengan audio/VN.',
    async execute(sock, m, msgData, user) {
        const {
            config,
            remoteJid,
            isQuoted,
            messageType,
            quotedType,
            mime,
            quotedMime,
            msg,
            quotedMsg,
            messageContent,
            commandName
        } = msgData;

        const tempFiles = [];

        try {
            const isVisual = (mediaMime, type) =>
                /image|video|webp|sticker/i.test(mediaMime) ||
                /imageMessage|videoMessage|stickerMessage/.test(type);
            const isAudio = (mediaMime, type) =>
                /audio/i.test(mediaMime) || type === 'audioMessage';
            const isVideo = (mediaMime, type) =>
                /video/i.test(mediaMime) || type === 'videoMessage';

            let visualTarget = null;
            let audioTarget = null;

            if (isVisual(mime, messageType) && isQuoted && isAudio(quotedMime, quotedType)) {
                visualTarget = { msg, type: messageType, mime };
                audioTarget = { msg: quotedMsg, type: quotedType, mime: quotedMime };
            } else if (isAudio(mime, messageType) && isQuoted && isVisual(quotedMime, quotedType)) {
                visualTarget = { msg: quotedMsg, type: quotedType, mime: quotedMime };
                audioTarget = { msg, type: messageType, mime };
            } else if (isQuoted && isVideo(quotedMime, quotedType)) {
                visualTarget = { msg: quotedMsg, type: quotedType, mime: quotedMime };
                audioTarget = visualTarget;
            } else if (isVideo(mime, messageType)) {
                visualTarget = { msg, type: messageType, mime };
                audioTarget = visualTarget;
            } else {
                const prefix = messageContent?.[0] || '.';
                const cmd = commandName || 'sa';
                return msgData.reply(
                    `Cara pakai *${prefix + cmd}* gampang banget kak~ (˶˃ ᵕ ˂˶) .ᐟ.ᐟ\n\n` +
                    `1. Kirim atau balas *video* bersuara (otomatis jadi stiker + audionya)\n` +
                    `2. Balas *audio/VN* sambil kirim *foto/video* dengan caption *${prefix + cmd}*\n` +
                    `3. Balas *foto/stiker/video* sambil kirim *audio/VN* dengan caption *${prefix + cmd}*\n\n` +
                    `_Maksimal durasi suara 30 detik & ukuran 1 MB yaa~_`
                );
            }

            await msgData.react('⏳');

            const exifData = {
                packName: config.BOT_NAME || 'Ryzumi Bot',
                packPublish: formatStickerAuthor(user, msgData)
            };

            const visualBuffer = await downloadMessageBuffer(visualTarget.msg, visualTarget.type);
            if (!visualBuffer || !visualBuffer.length) {
                throw new Error('Gagal mengunduh media visual.');
            }

            const audioSourceBuffer = audioTarget === visualTarget
                ? visualBuffer
                : await downloadMessageBuffer(audioTarget.msg, audioTarget.type);
            if (!audioSourceBuffer || !audioSourceBuffer.length) {
                throw new Error('Gagal mengunduh media audio.');
            }

            const [stickerBuffer, soundBuffer] = await Promise.all([
                visualToStickerBuffer(visualBuffer, visualTarget.mime, visualTarget.type, exifData),
                toOggOpus(audioSourceBuffer, tempFiles)
            ]);

            const meta = await sharp(stickerBuffer).metadata().catch(() => ({}));

            await sendSoundSticker(
                sock,
                remoteJid,
                {
                    sticker: stickerBuffer,
                    sound: soundBuffer,
                    isAnimated: isAnimatedWebP(stickerBuffer),
                    width: meta.width || 512,
                    height: meta.height || 512
                },
                { quoted: m }
            );

            await msgData.react('✅');
        } catch (error) {
            console.error('Error in sticker-audio plugin:', error);
            await msgData.react('❌');

            if (error.message === 'NO_AUDIO_STREAM') {
                return msgData.reply('Uwaaa gomenasai kak, videonya nggak ada suaranya nih~ Kirim video bersuara atau gabungkan dengan audio/VN yaa (╥﹏╥)');
            }
            if (error.message === 'AUDIO_TOO_LARGE') {
                return msgData.reply('Uwaaa ukuran audionya terlalu besar (> 1 MB) nih kak~ Coba pakai audio yang lebih pendek yaa (｡T ω T｡)');
            }
            await msgData.reply(`Waaa gawat! Audio stikernya gagal dibuat: ${error.message || 'Terjadi kesalahan'}.. (｡T ω T｡)`);
        } finally {
            for (const filePath of tempFiles) {
                if (filePath && fs.existsSync(filePath)) {
                    fs.unlink(filePath, () => {});
                }
            }
        }
    }
};

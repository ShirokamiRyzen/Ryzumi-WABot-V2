import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import ffmpeg from 'fluent-ffmpeg';
import sharp from 'sharp';
import webpmux from 'node-webpmux';

const execFileAsync = promisify(execFile);

const tmpDir = path.join(process.cwd(), 'tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir);

const MAX_ANIMATED_WEBP_BYTES = 950 * 1024;
const VIDEO_WEBP_PRESETS = [
    { fps: 15, size: 512, quality: 50 },
    { fps: 12, size: 384, quality: 35 },
    { fps: 10, size: 320, quality: 25 },
    { fps: 8, size: 256, quality: 18 },
    { fps: 6, size: 224, quality: 12 }
];

function safeUnlink(filePath) {
    if (filePath && fs.existsSync(filePath)) {
        try {
            fs.unlinkSync(filePath);
        } catch {}
    }
}

/**
 * Image to WebP
 */
async function imageToWebp(media) {
    const tmpFileIn = path.join(tmpDir, `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.jpg`);
    const tmpFileOut = path.join(tmpDir, `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.webp`);

    try {
        fs.writeFileSync(tmpFileIn, media);

        await new Promise((resolve, reject) => {
            ffmpeg(tmpFileIn)
                .on('error', reject)
                .on('end', () => resolve(true))
                .addOutputOptions([
                    '-vcodec', 'libwebp',
                    '-vf', 'scale=512:512:flags=lanczos:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
                    '-q:v', '80',
                    '-compression_level', '6'
                ])
                .toFormat('webp')
                .save(tmpFileOut);
        });

        return fs.readFileSync(tmpFileOut);
    } finally {
        safeUnlink(tmpFileIn);
        safeUnlink(tmpFileOut);
    }
}

/**
 * Video to WebP with adaptive compression to stay under WhatsApp's ~1 MB animated sticker limit
 */
async function videoToWebp(media, maxBytes = MAX_ANIMATED_WEBP_BYTES) {
    const tmpFileIn = path.join(tmpDir, `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.mp4`);
    const tmpFileOut = path.join(tmpDir, `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.webp`);

    try {
        fs.writeFileSync(tmpFileIn, media);

        let buff = null;
        for (const preset of VIDEO_WEBP_PRESETS) {
            await new Promise((resolve, reject) => {
                ffmpeg(tmpFileIn)
                    .on('error', reject)
                    .on('end', () => resolve(true))
                    .addOutputOptions([
                        '-vcodec', 'libwebp',
                        '-vf', `fps=${preset.fps},scale=${preset.size}:${preset.size}:flags=lanczos:force_original_aspect_ratio=decrease,format=rgba,pad=${preset.size}:${preset.size}:(ow-iw)/2:(oh-ih)/2:color=#00000000`,
                        '-loop', '0',
                        '-ss', '00:00:00',
                        '-t', '00:00:25',
                        '-preset', 'default',
                        '-q:v', String(preset.quality),
                        '-compression_level', '4',
                        '-an'
                    ])
                    .toFormat('webp')
                    .save(tmpFileOut);
            });

            buff = fs.readFileSync(tmpFileOut);
            if (buff.length <= maxBytes) break;
        }

        return buff;
    } finally {
        safeUnlink(tmpFileIn);
        safeUnlink(tmpFileOut);
    }
}

/**
 * Format sticker author watermark: Name (+WhatsApp Number)
 */
function formatStickerAuthor(user, msgData) {
    const jid = (user?.jid?.endsWith('@s.whatsapp.net') ? user.jid : '') ||
                (msgData?.senderJid?.endsWith('@s.whatsapp.net') ? msgData.senderJid : '') ||
                user?.jid || msgData?.senderJid || '';
    const rawNumber = jid.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    const userNumber = rawNumber ? `+${rawNumber}` : '';

    let userName = (user?.name || msgData?.pushName || '').trim();
    if (!userName || (rawNumber && userName.replace(/[^0-9]/g, '') === rawNumber)) {
        userName = 'User';
    }

    return userNumber ? `${userName} (${userNumber})` : userName;
}

/**
 * Create EXIF metadata and write to WebP
 */
async function writeExif(media, metadata) {
    const img = new webpmux.Image();
    await img.load(media);
    
    let packname = metadata?.packName || 'Ryzumi Bot';
    let author = metadata?.packPublish || (metadata?.user || metadata?.msgData ? formatStickerAuthor(metadata.user, metadata.msgData) : 'User');

    const json = {
        'sticker-pack-id': 'Ryzumi-WABot-V2',
        'sticker-pack-name': packname,
        'sticker-pack-publisher': author,
        'emojis': ['😊']
    };

    let exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
    let jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
    let exif = Buffer.concat([exifAttr, jsonBuffer]);
    
    exif.writeUIntLE(jsonBuffer.length, 14, 4);

    img.exif = exif;

    return await img.save(null);
}

/**
 * Check if buffer is a valid WebP file
 */
function isWebP(buffer) {
    return Buffer.isBuffer(buffer) &&
        buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP';
}

/**
 * Check if WebP buffer is animated
 */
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

/**
 * Probe media duration in seconds using ffprobe
 */
async function getMediaDuration(filePath) {
    try {
        const { stdout } = await execFileAsync('ffprobe', [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            filePath
        ]);
        const duration = parseFloat(stdout.trim());
        return Number.isFinite(duration) && duration > 0 ? duration : null;
    } catch {
        return null;
    }
}

/**
 * Merge MP4 video buffer with sticker audio buffer (Ogg Opus / M4A) into WhatsApp-compatible MP4 (H.264 + AAC)
 */
async function mergeVideoAudio(videoBuffer, audioBuffer) {
    const id = crypto.randomBytes(6).readUIntLE(0, 6).toString(36);
    const tmpVideo = path.join(tmpDir, `${id}-v.mp4`);
    const tmpAudio = path.join(tmpDir, `${id}-a.bin`);
    const tmpOut = path.join(tmpDir, `${id}-out.mp4`);

    try {
        fs.writeFileSync(tmpVideo, videoBuffer);
        fs.writeFileSync(tmpAudio, audioBuffer);

        const [videoDuration, audioDuration] = await Promise.all([
            getMediaDuration(tmpVideo),
            getMediaDuration(tmpAudio)
        ]);

        const shouldLoopVideo = videoDuration && audioDuration
            ? videoDuration + 0.15 < audioDuration
            : true;

        const args = shouldLoopVideo
            ? [
                '-y', '-loglevel', 'error',
                '-stream_loop', '-1',
                '-i', tmpVideo,
                '-i', tmpAudio,
                '-map', '0:v:0',
                '-map', '1:a:0',
                '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
                '-c:v', 'libx264',
                '-preset', 'veryfast',
                '-pix_fmt', 'yuv420p',
                '-c:a', 'aac',
                '-b:a', '128k',
                '-ar', '44100',
                '-ac', '2',
                '-shortest',
                '-movflags', '+faststart',
                tmpOut
            ]
            : [
                '-y', '-loglevel', 'error',
                '-i', tmpVideo,
                '-i', tmpAudio,
                '-map', '0:v:0',
                '-map', '1:a:0',
                '-c:v', 'copy',
                '-c:a', 'aac',
                '-b:a', '128k',
                '-ar', '44100',
                '-ac', '2',
                '-movflags', '+faststart',
                tmpOut
            ];

        await execFileAsync('ffmpeg', args);
        return fs.readFileSync(tmpOut);
    } finally {
        safeUnlink(tmpVideo);
        safeUnlink(tmpAudio);
        safeUnlink(tmpOut);
    }
}

/**
 * Convert a static WebP sticker + audio buffer into an MP4 video (H.264 + AAC)
 */
async function staticStickerAudioToMp4(webpBuffer, audioBuffer) {
    const id = crypto.randomBytes(6).readUIntLE(0, 6).toString(36);
    const tmpImage = path.join(tmpDir, `${id}-img.png`);
    const tmpAudio = path.join(tmpDir, `${id}-a.bin`);
    const tmpOut = path.join(tmpDir, `${id}-out.mp4`);

    try {
        const pngBuffer = await sharp(webpBuffer)
            .flatten({ background: '#ffffff' })
            .png()
            .toBuffer();

        fs.writeFileSync(tmpImage, pngBuffer);
        fs.writeFileSync(tmpAudio, audioBuffer);

        await execFileAsync('ffmpeg', [
            '-y', '-loglevel', 'error',
            '-loop', '1',
            '-framerate', '15',
            '-i', tmpImage,
            '-i', tmpAudio,
            '-map', '0:v:0',
            '-map', '1:a:0',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v', 'libx264',
            '-tune', 'stillimage',
            '-preset', 'veryfast',
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-ar', '44100',
            '-ac', '2',
            '-shortest',
            '-movflags', '+faststart',
            tmpOut
        ]);

        return fs.readFileSync(tmpOut);
    } finally {
        safeUnlink(tmpImage);
        safeUnlink(tmpAudio);
        safeUnlink(tmpOut);
    }
}

export {
    imageToWebp,
    videoToWebp,
    writeExif,
    formatStickerAuthor,
    isWebP,
    isAnimatedWebP,
    mergeVideoAudio,
    staticStickerAudioToMp4
};

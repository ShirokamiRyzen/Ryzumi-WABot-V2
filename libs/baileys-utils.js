import { isJidBroadcast, jidNormalizedUser, normalizeMessageContent, toBuffer } from 'baileys';
import config from '../config.js';
import { cacheMessage } from './messageCache.js';

const AUTO_HD_PATCHED = Symbol.for('ryzumi.sock.autoHdMedia');

const isEligibleForHd = (jid, content, options = {}) => {
    if (!content || typeof content !== 'object') return false;
    if (options?.hd === false || content.hd === false) return false;
    if (content.edit || content.delete || content.viewOnce || content.association || content.albumParentKey) {
        return false;
    }
    if (options?.broadcast || isJidBroadcast(jid)) return false;

    const hasImage = 'image' in content && Boolean(content.image);
    const hasVideo = 'video' in content && Boolean(content.video) && !content.ptv && !content.gifPlayback;

    return hasImage || hasVideo;
};

/**
 * Wrap sock.sendMessage so every regular image/video automatically sends an HD dual-upload pair
 * using Baileys v7.1.1 official `association: { type: 'HD', parent }`.
 * Pass `{ hd: false }` in options to opt out for a specific send.
 * @param {import('baileys').WASocket} sock
 */
export const attachAutoHdMedia = (sock) => {
    if (!sock || typeof sock.sendMessage !== 'function' || sock[AUTO_HD_PATCHED]) {
        return sock;
    }

    const originalSendMessage = sock.sendMessage.bind(sock);

    sock.sendMessage = async (jid, content, options = {}) => {
        if (!isEligibleForHd(jid, content, options)) {
            return originalSendMessage(jid, content, options);
        }

        const mediaKey = 'image' in content && content.image ? 'image' : 'video';
        let mediaSource = content[mediaKey];
        let sendContent = content;

        // Buffer non-replayable streams once so both standard & HD uploads can reuse the bytes
        if (mediaSource && typeof mediaSource === 'object' && 'stream' in mediaSource && mediaSource.stream) {
            mediaSource = await toBuffer(mediaSource.stream);
            sendContent = { ...content, [mediaKey]: mediaSource };
        }

        const sent = await originalSendMessage(jid, sendContent, options);

        if (sent?.key?.id) {
            const hdPayload = {
                [mediaKey]: mediaSource,
                association: { type: 'HD', parent: sent }
            };
            if (content.mimetype) hdPayload.mimetype = content.mimetype;
            if (mediaKey === 'video' && content.seconds) hdPayload.seconds = content.seconds;

            await originalSendMessage(jid, hdPayload).catch((err) => {
                console.warn(`[Auto-HD] Gagal mengirim versi HD (${mediaKey}):`, err?.message || err);
            });
        }

        return sent;
    };

    sock[AUTO_HD_PATCHED] = true;
    return sock;
};

/**
 * Fetch profile picture URL using official Baileys profilePictureUrl (tcToken fixed in v7.1.0)
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID, LID, or Group JID
 * @param {'image'|'preview'} type
 * @returns {Promise<string>}
 */
export const getPP = async (sock, jid, type = 'image') => {
    try {
        if (!jid) return config.RYZUMI_DEFAULT_PP;
        const normalizedJid = jidNormalizedUser(jid);
        const url = await sock.profilePictureUrl(normalizedJid, type);
        return url || config.RYZUMI_DEFAULT_PP;
    } catch {
        return config.RYZUMI_DEFAULT_PP;
    }
};

/**
 * Send WhatsApp Album Message (Multiple images/videos grouped into an album)
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {Array<{ image?: Buffer|string|{ url: string }, video?: Buffer|string|{ url: string }, caption?: string }>} medias
 * @param {object} [options] Options passed to initial parent message (e.g. { quoted: m })
 * @returns {Promise<{ albumMsg: any, sentMessages: Array<any> }>}
 */
export const sendAlbumMessage = async (sock, jid, medias, options = {}) => {
    if (!Array.isArray(medias) || medias.length === 0) {
        throw new Error('Medias array must not be empty.');
    }

    let expectedImageCount = 0;
    let expectedVideoCount = 0;

    for (const item of medias) {
        if (item.video) {
            expectedVideoCount++;
        } else {
            expectedImageCount++;
        }
    }

    const albumMsg = await sock.sendMessage(jid, {
        album: {
            expectedImageCount,
            expectedVideoCount
        }
    }, options);

    const sentMessages = [];
    for (const item of medias) {
        const mediaPayload = item.video
            ? {
                video: typeof item.video === 'string' ? { url: item.video } : item.video,
                caption: item.caption || ''
            }
            : {
                image: typeof item.image === 'string' ? { url: item.image } : item.image,
                caption: item.caption || ''
            };

        const sent = await sock.sendMessage(jid, {
            ...mediaPayload,
            association: { type: 'MEDIA_ALBUM', parent: albumMsg }
        });
        sentMessages.push(sent);
    }

    return { albumMsg, sentMessages };
};

/**
 * Send WhatsApp Sticker with Sound using Baileys v7.2.2 native `sound` option
 * (Ogg Opus or MP4/M4A, max 1 MB and 30 seconds).
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ sticker: Buffer|string|{ url: string }, sound: Buffer|string|{ url: string }, isAnimated?: boolean, width?: number, height?: number }} payload
 * @param {object} [options] Message generation options (e.g. { quoted: m })
 */
export const sendSoundSticker = async (sock, jid, payload, options = {}) => {
    const { sticker, sound, isAnimated, width, height } = payload || {};
    if (!sticker || !sound) {
        throw new Error('Sticker and sound are required.');
    }

    const message = {
        sticker: typeof sticker === 'string' ? { url: sticker } : sticker,
        sound: typeof sound === 'string' ? { url: sound } : sound
    };

    if (typeof isAnimated === 'boolean') message.isAnimated = isAnimated;
    if (width) message.width = width;
    if (height) message.height = height;

    const sent = await sock.sendMessage(jid, message, options);
    if (sent) cacheMessage(sent);
    return sent;
};

/**
 * Resolve embedded `audioMessage` for a quoted sound sticker.
 * WhatsApp clients strip `audioMessage` when quoting a sound sticker, so if it is missing
 * (and not in local cache), request the original message on-demand from the primary phone
 * via Baileys `requestPlaceholderResend` (works for older stickers sent before bot startup).
 * @param {import('baileys').WASocket} sock
 * @param {object} m Raw Baileys message
 * @param {object} msgData Extracted message data
 * @param {number} [timeoutMs=7500]
 * @returns {Promise<object|null>}
 */
export const fetchQuotedStickerAudio = async (sock, m, msgData, timeoutMs = 7500) => {
    const existingAudio = msgData?.quotedMsg?.stickerMessage?.audioMessage;
    if (existingAudio && (existingAudio.url || existingAudio.directPath)) {
        return existingAudio;
    }

    const stanzaId = msgData?.contextInfo?.stanzaId;
    const remoteJid = m?.key?.remoteJid;
    if (!stanzaId || !remoteJid || typeof sock?.requestPlaceholderResend !== 'function' || !sock?.ev) {
        return null;
    }

    const rawParticipant = msgData.contextInfo?.participant || '';
    const botIdUser = (sock?.user?.id || '').split(':')[0].split('@')[0];
    const botLidUser = (sock?.user?.lid || '').split(':')[0].split('@')[0];
    const participantUser = rawParticipant.split(':')[0].split('@')[0];
    const isQuotedFromMe = Boolean(
        participantUser && (
            (botIdUser && participantUser === botIdUser) ||
            (botLidUser && participantUser === botLidUser)
        )
    );

    const quotedKey = {
        remoteJid,
        fromMe: isQuotedFromMe,
        id: stanzaId,
        ...(msgData.isGroup && !isQuotedFromMe && rawParticipant ? { participant: rawParticipant } : {})
    };

    return new Promise((resolve) => {
        let settled = false;

        const finish = (audioMsg) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            sock.ev.off('messages.upsert', onUpsert);
            resolve(audioMsg && (audioMsg.url || audioMsg.directPath) ? audioMsg : null);
        };

        const onUpsert = ({ messages }) => {
            if (!Array.isArray(messages)) return;
            for (const msg of messages) {
                if (msg?.key?.id !== stanzaId || !msg?.message) continue;
                const unwrapped = normalizeMessageContent(msg.message);
                finish(unwrapped?.stickerMessage?.audioMessage || null);
                return;
            }
        };

        const timer = setTimeout(() => finish(null), timeoutMs);
        sock.ev.on('messages.upsert', onUpsert);

        sock.requestPlaceholderResend(quotedKey).then((res) => {
            if (!res) finish(null);
        }).catch(() => finish(null));
    });
};

const sendWithTextFallback = async (sock, jid, message, fallbackBody, { mentions, contextInfo } = {}, options = {}, label = 'Interactive') => {
    const extra = {};
    if (mentions) extra.mentions = mentions;
    if (contextInfo) extra.contextInfo = contextInfo;

    try {
        return await sock.sendMessage(jid, { ...message, ...extra }, options);
    } catch (err) {
        console.warn(`[${label}] Gagal mengirim pesan interaktif, fallback ke teks:`, err?.message || err);
        return sock.sendMessage(jid, { text: fallbackBody || '', ...extra }, options);
    }
};

/**
 * Send quick-reply buttons (up to 10) using Baileys v7.3.0 `replyButtons`.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ header?: object, body: string, footer?: string, buttons: Array<{ id: string, text: string }>, mentions?: string[], contextInfo?: object }} payload
 * @param {object} [options]
 */
export const sendReplyButtons = async (sock, jid, payload, options = {}) => {
    const { header, body = '', footer, buttons = [], mentions, contextInfo } = payload || {};
    const mapped = buttons.slice(0, 10).map((btn) => ({
        id: btn.id,
        text: btn.text
    }));

    const replyButtons = { body, buttons: mapped };
    if (header) replyButtons.header = header;
    if (footer) replyButtons.footer = footer;

    return sendWithTextFallback(sock, jid, { replyButtons }, body, { mentions, contextInfo }, options, 'ReplyButtons');
};

/**
 * Send CTA buttons (`cta_copy`, `cta_url`, `cta_call`) using Baileys v7.3.0 `interactive.nativeFlow`.
 * In 1:1 chats Baileys automatically applies per-device hybrid patching for `cta_copy`.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ header?: object, body: string, footer?: string, buttons?: Array<object>, limitedTimeOffer?: object, copyButtonFormat?: 'auto'|'offer'|'wrapped'|'interactive', mentions?: string[], contextInfo?: object }} payload
 * @param {object} [options]
 */
export const sendCtaButtons = async (sock, jid, payload, options = {}) => {
    const { header, body = '', footer, buttons = [], limitedTimeOffer, copyButtonFormat, mentions, contextInfo } = payload || {};
    const nativeFlow = {
        buttons: buttons.slice(0, 3)
    };
    if (limitedTimeOffer) nativeFlow.limitedTimeOffer = limitedTimeOffer;
    if (copyButtonFormat) nativeFlow.copyButtonFormat = copyButtonFormat;

    const interactive = { body, nativeFlow };
    if (header) interactive.header = header;
    if (footer) interactive.footer = footer;

    return sendWithTextFallback(sock, jid, { interactive }, body, { mentions, contextInfo }, options, 'CtaButtons');
};

/**
 * Send a Baileys v7.3.0 Offer button card (`limitedTimeOffer`) with optional CTA/quick-reply buttons below it.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ header?: object, body: string, footer?: string, offer: { text: string, copyCode?: string, url?: string, expirationTime?: number|Date }, buttons?: Array<object>, copyButtonFormat?: 'auto'|'offer'|'wrapped'|'interactive', mentions?: string[], contextInfo?: object }} payload
 * @param {object} [options]
 */
export const sendOfferButton = async (sock, jid, payload, options = {}) => {
    const { header, body = '', footer, offer, buttons = [], copyButtonFormat, mentions, contextInfo } = payload || {};
    const nativeFlow = {
        limitedTimeOffer: offer
    };
    if (buttons.length) nativeFlow.buttons = buttons.slice(0, 3);
    if (copyButtonFormat) nativeFlow.copyButtonFormat = copyButtonFormat;

    const interactive = { body, nativeFlow };
    if (header) interactive.header = header;
    if (footer) interactive.footer = footer;

    return sendWithTextFallback(sock, jid, { interactive }, body, { mentions, contextInfo }, options, 'OfferButton');
};

/**
 * Send a WhatsApp single-select list message using Baileys v7.3.0 `list`.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ title?: string, body: string, footer?: string, buttonText: string, sections: Array<object>, mentions?: string[], contextInfo?: object }} payload
 * @param {object} [options]
 */
export const sendListMessage = async (sock, jid, payload, options = {}) => {
    const { title, body = '', footer, buttonText, sections = [], mentions, contextInfo } = payload || {};
    const list = { body, buttonText, sections };
    if (title) list.title = title;
    if (footer) list.footer = footer;

    return sendWithTextFallback(sock, jid, { list }, body, { mentions, contextInfo }, options, 'ListMessage');
};

/**
 * Send a WhatsApp carousel message using Baileys v7.3.0 `interactive.carousel`.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ body: string, footer?: string, cards: Array<object>, mentions?: string[], contextInfo?: object }} payload
 * @param {object} [options]
 */
export const sendCarouselMessage = async (sock, jid, payload, options = {}) => {
    const { body = '', footer, cards = [], mentions, contextInfo } = payload || {};
    const interactive = {
        body,
        carousel: { cards }
    };
    if (footer) interactive.footer = footer;

    return sendWithTextFallback(sock, jid, { interactive }, body, { mentions, contextInfo }, options, 'CarouselMessage');
};

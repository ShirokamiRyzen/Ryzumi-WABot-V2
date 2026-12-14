import { generateWAMessage, isJidBroadcast, isJidGroup, jidNormalizedUser, proto, toBuffer } from 'baileys';
import config from '../config.js';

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

    return sock.sendMessage(jid, message, options);
};

/**
 * Send CTA buttons (`cta_copy`, `cta_url`, `cta_call`) inside a `buttonsMessage` (`replyButtons`)
 * with `Type.NATIVE_FLOW`, which Baileys v7.2.2 pairs with the Android-compatible hosted `<biz>` node.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid Target JID
 * @param {{ body: string, footer?: string, header?: object, buttons: Array<{ type: 'cta_copy', text: string, code: string, id?: string } | { type: 'cta_url', text: string, url: string, merchantUrl?: string, id?: string } | { type: 'cta_call', text: string, phoneNumber: string, id?: string }> }} payload
 * @param {object} [options]
 */
export const sendCtaButtons = async (sock, jid, payload, options = {}) => {
    const { body, footer, header, buttons = [] } = payload || {};
    const mappedButtons = buttons.map((btn, idx) => {
        const id = btn.id || `${btn.type}_${idx}`;
        if (btn.type === 'cta_copy') {
            return {
                buttonId: id,
                buttonText: { displayText: btn.text },
                type: proto.Message.ButtonsMessage.Button.Type.NATIVE_FLOW,
                nativeFlowInfo: {
                    name: 'cta_copy',
                    paramsJson: JSON.stringify({
                        display_text: btn.text,
                        id,
                        copy_code: btn.code
                    })
                }
            };
        }
        if (btn.type === 'cta_url') {
            return {
                buttonId: id,
                buttonText: { displayText: btn.text },
                type: proto.Message.ButtonsMessage.Button.Type.NATIVE_FLOW,
                nativeFlowInfo: {
                    name: 'cta_url',
                    paramsJson: JSON.stringify({
                        display_text: btn.text,
                        url: btn.url,
                        merchant_url: btn.merchantUrl || btn.url
                    })
                }
            };
        }
        if (btn.type === 'cta_call') {
            return {
                buttonId: id,
                buttonText: { displayText: btn.text },
                type: proto.Message.ButtonsMessage.Button.Type.NATIVE_FLOW,
                nativeFlowInfo: {
                    name: 'cta_call',
                    paramsJson: JSON.stringify({
                        display_text: btn.text,
                        phone_number: btn.phoneNumber
                    })
                }
            };
        }
        return btn;
    });

    const replyButtons = {
        body,
        footer,
        buttons: mappedButtons
    };
    if (header) replyButtons.header = header;

    const fullMsg = await generateWAMessage(jid, { replyButtons }, {
        userJid: sock.user?.id,
        upload: sock.waUploadToServer,
        quoted: options.quoted
    });

    const additionalNodes = [
        {
            tag: 'biz',
            attrs: {},
            content: [
                {
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
                }
            ]
        }
    ];

    if (!isJidGroup(jid)) {
        additionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
    }

    await sock.relayMessage(jid, fullMsg.message, {
        messageId: fullMsg.key.id,
        additionalNodes
    });

    return fullMsg;
};

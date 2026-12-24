import {
    downloadContentFromMessage,
    getInteractiveResponse,
    toBuffer,
    isJidGroup,
    isLidUser,
    isPnUser,
    jidNormalizedUser
} from 'baileys';
import { resolveLidToJid } from '../lid-resolver.js';
import { unwrapMessage, getMessageType, getMessageContent } from './messageUnwrapper.js';
import {
    getPP,
    sendAlbumMessage,
    sendReplyButtons,
    sendCtaButtons,
    sendOfferButton,
    sendListMessage,
    sendCarouselMessage
} from '../baileys-utils.js';
import { getCachedMessage } from '../messageCache.js';
import config from '../../config.js';
import User from '../../databases/orm/User.js';
import Group from '../../databases/orm/Group.js';

export const extractMessageData = (m, sock) => {
    const rawRemoteJid = m.key.remoteJid;
    const isGroup = isJidGroup(rawRemoteJid);
    const fromMe = m.key.fromMe;
    const rawBotId = sock?.user?.id || '';
    const botJid = rawBotId ? resolveLidToJid(jidNormalizedUser(rawBotId), sock) : '';

    let rawSenderJid;
    if (fromMe) {
        rawSenderJid = botJid;
    } else {
        rawSenderJid = isGroup ? (m.key.participant || rawRemoteJid) : rawRemoteJid;
        if (rawSenderJid && isLidUser(rawSenderJid)) {
            if (isGroup && isPnUser(m.key.participantAlt)) {
                rawSenderJid = m.key.participantAlt;
            } else if (!isGroup && isPnUser(m.key.remoteJidAlt)) {
                rawSenderJid = m.key.remoteJidAlt;
            }
        }
    }

    const senderJid = resolveLidToJid(rawSenderJid, sock);

    const msg = unwrapMessage(m.message);
    const messageType = getMessageType(msg);
    const interactiveResponse = getInteractiveResponse(m);
    const rawContent = getMessageContent(msg, messageType).trim();
    const messageContent = rawContent || (interactiveResponse?.id || interactiveResponse?.text || '').trim();

    const prefixes = ['.', '!', '/', '#'];
    let commandName = '';
    let args = [];

    const matchedPrefix = prefixes.find(p => messageContent.startsWith(p));
    if (matchedPrefix) {
        args = messageContent.slice(matchedPrefix.length).trim().split(/ +/);
        commandName = args.shift().toLowerCase();
    }

    const contextInfo = msg[messageType]?.contextInfo || {};
    const isQuoted = !!contextInfo.quotedMessage;

    let quotedMsg = isQuoted ? unwrapMessage(contextInfo.quotedMessage) : null;
    let quotedType = isQuoted ? getMessageType(quotedMsg) : '';

    // Fallback ke messageCache jika quotedMessage kehilangan url/directPath (misal reply pesan view-once)
    // atau kehilangan audioMessage pada sound sticker (WhatsApp strip audioMessage saat quote)
    if (isQuoted && contextInfo.stanzaId) {
        const quotedMediaObj = quotedMsg?.[quotedType];
        const isStrippedMedia = !quotedMediaObj || (!quotedMediaObj.url && !quotedMediaObj.directPath);
        const isStickerWithoutAudio = quotedType === 'stickerMessage' && !quotedMediaObj?.audioMessage;
        if (isStrippedMedia || isStickerWithoutAudio) {
            const cached = getCachedMessage(contextInfo.stanzaId);
            if (cached?.message) {
                const unwrappedCached = unwrapMessage(cached.message);
                const cachedType = getMessageType(unwrappedCached);
                if (cachedType && unwrappedCached[cachedType]) {
                    if (isStrippedMedia) {
                        quotedMsg = unwrappedCached;
                        quotedType = cachedType;
                    } else if (cachedType === 'stickerMessage' && unwrappedCached.stickerMessage?.audioMessage) {
                        quotedMsg = {
                            ...quotedMsg,
                            stickerMessage: {
                                ...quotedMsg.stickerMessage,
                                audioMessage: unwrappedCached.stickerMessage.audioMessage
                            }
                        };
                    }
                }
            }
        }
    }

    const quotedContent = isQuoted ? getMessageContent(quotedMsg, quotedType) : '';

    const isMedia = /imageMessage|videoMessage|audioMessage|stickerMessage|documentMessage/.test(messageType);
    const mime = msg[messageType]?.mimetype || '';

    const isQuotedMedia = isQuoted && /imageMessage|videoMessage|audioMessage|stickerMessage|documentMessage/.test(quotedType);
    const quotedMime = isQuoted ? (quotedMsg[quotedType]?.mimetype || '') : '';

    const remoteJid = resolveLidToJid(rawRemoteJid, sock);
    const fileName = msg.documentMessage?.fileName || quotedMsg?.documentMessage?.fileName || '';

    return {
        // Core Properties
        isGroup,
        remoteJid,
        senderJid,
        fromMe,
        fileName,
        pushName: m.pushName || 'User',
        messageType,
        messageContent,
        commandName,
        args,
        isQuoted,
        quotedMsg,
        quotedType,
        quotedContent,
        isMedia,
        mime,
        quotedMime,
        isQuotedMedia,
        mentions: contextInfo.mentionedJid || [],
        msg,
        contextInfo,
        interactiveResponse,

        // Modular Access
        config,
        db: { User, Group },

        // Helper Methods
        parseTargetJid: () => {
            let targetJid = null;
            if (contextInfo.mentionedJid?.length > 0) {
                targetJid = contextInfo.mentionedJid[0];
            } else if (isQuoted) {
                targetJid = contextInfo.participant || contextInfo.remoteJid;
                if (quotedType === 'contactMessage') {
                    const vcard = quotedMsg.contactMessage.vcard;
                    if (vcard && vcard.includes('waid=')) {
                        targetJid = vcard.split('waid=')[1].split(/[\n:]/)[0] + '@s.whatsapp.net';
                    }
                }
            } else if (args[0]) {
                const num = args[0].replace(/[^0-9]/g, '');
                if (num.length >= 10) {
                    targetJid = num + '@s.whatsapp.net';
                }
            }
            if (!targetJid) return null;

            const resolved = resolveLidToJid(targetJid, sock);
            if (isJidGroup(resolved)) return resolved;
            return jidNormalizedUser(resolved);
        },

        downloadMedia: async () => {
            let targetMsg = null;
            let targetType = '';

            if (/image|video|audio|sticker|document/i.test(messageType)) {
                targetMsg = msg;
                targetType = messageType;
            } else if (isQuoted && /image|video|audio|sticker|document/i.test(quotedType)) {
                targetMsg = quotedMsg;
                targetType = quotedType;
            }

            if (!targetMsg || !targetType) return null;

            const mediaType = targetType.replace('Message', '');
            const baileysType = mediaType === 'sticker' ? 'image' : mediaType;
            const mediaObj = targetMsg[targetType] || targetMsg;

            // Baileys v7.1.0 secara resmi menangani placeholder host (a.whatsapp.net) di dalam downloadContentFromMessage
            const stream = await downloadContentFromMessage(mediaObj, baileysType);
            return await toBuffer(stream);
        },

        reply: async (text) => sock.sendMessage(remoteJid, { text }, { quoted: m }),
        react: async (emoji) => sock.sendMessage(remoteJid, { react: { text: emoji, key: m.key } }),
        getPP: async (jid, type = 'image') => getPP(sock, jid, type),
        sendAlbum: async (medias, options = {}) => sendAlbumMessage(sock, remoteJid, medias, { quoted: m, ...options }),
        sendButtons: (payload, options = {}) => sendReplyButtons(sock, remoteJid, payload, { quoted: m, ...options }),
        sendCta: (payload, options = {}) => sendCtaButtons(sock, remoteJid, payload, { quoted: m, ...options }),
        sendOffer: (payload, options = {}) => sendOfferButton(sock, remoteJid, payload, { quoted: m, ...options }),
        sendList: (payload, options = {}) => sendListMessage(sock, remoteJid, payload, { quoted: m, ...options }),
        sendCarousel: (payload, options = {}) => sendCarouselMessage(sock, remoteJid, payload, { quoted: m, ...options })
    };
};

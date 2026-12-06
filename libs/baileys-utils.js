import { jidNormalizedUser } from 'baileys';
import config from '../config.js';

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
            albumParentKey: albumMsg.key
        });
        sentMessages.push(sent);
    }

    return { albumMsg, sentMessages };
};

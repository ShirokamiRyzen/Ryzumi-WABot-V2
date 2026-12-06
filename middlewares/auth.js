import { areJidsSameUser, isJidGroup, isJidStatusBroadcast, jidNormalizedUser } from 'baileys';
import User from '../databases/orm/User.js';
import Group from '../databases/orm/Group.js';
import Setting from '../databases/orm/Setting.js';
import config from '../config.js';
import { resolveLidToJid, resolveLidToJidAsync } from '../libs/lid-resolver.js';
import { getGroupMetadata, setGroupMetadata } from '../libs/groupCache.js';

export const processAuth = async (sock, msgData) => {
    // Jangan simpan grup atau status broadcast ke tabel User
    if (isJidGroup(msgData.senderJid) || isJidStatusBroadcast(msgData.senderJid)) {
        const [setting] = await Setting.findOrCreate({
            where: { id: 1 },
            defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
        });
        return {
            user: {
                jid: msgData.senderJid,
                name: msgData.pushName || 'System',
                is_registered: false,
                is_premium: false,
                is_banned: false,
                limit: 0,
                isOwner: false,
                save: async () => {},
                update: async () => {}
            },
            group: null,
            setting
        };
    }

    // Resolusi LID ke JID secara asinkron menggunakan API resmi Baileys lidMapping sebelum load User
    msgData.senderJid = await resolveLidToJidAsync(msgData.senderJid, sock);

    const [user] = await User.findOrCreate({
        where: { jid: msgData.senderJid },
        defaults: {
            name: msgData.pushName,
            is_registered: false
        }
    });

    if (user.name !== msgData.pushName && msgData.pushName) {
        await user.update({ name: msgData.pushName });
    }

    const ownerJid = config.OWNER_NUMBER.includes('@') ? config.OWNER_NUMBER : `${config.OWNER_NUMBER}@s.whatsapp.net`;
    const botJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';

    const isOwner = areJidsSameUser(msgData.senderJid, ownerJid) ||
        (botJid && areJidsSameUser(msgData.senderJid, botJid)) ||
        msgData.fromMe;

    user.isOwner = isOwner;

    let group = null;
    if (msgData.isGroup) {
        let metadata = getGroupMetadata(msgData.remoteJid);
        const dbGroup = await Group.findOne({ where: { jid: msgData.remoteJid } });

        if (!metadata) {
            try {
                const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('Fetch timeout')), ms));
                metadata = await Promise.race([
                    sock.groupMetadata(msgData.remoteJid),
                    timeout(2000)
                ]);

                setGroupMetadata(msgData.remoteJid, metadata);
            } catch {
                metadata = {
                    id: msgData.remoteJid,
                    subject: dbGroup?.name || 'Unknown Group',
                    participants: []
                };
            }
        }

        const [groupData, created] = await Group.findOrCreate({
            where: { jid: msgData.remoteJid },
            defaults: { name: metadata.subject }
        });

        group = groupData;

        if (!created && group.name !== metadata.subject && metadata.subject !== 'Unknown Group') {
            await group.update({ name: metadata.subject });
        }

        const botId = sock.user?.id;
        const botLid = sock.user?.lid;

        const participant = metadata.participants.find(p =>
            areJidsSameUser(p.id, msgData.senderJid) ||
            areJidsSameUser(resolveLidToJid(p.id, sock), msgData.senderJid)
        );
        msgData.isAdmin = participant?.admin !== null && participant?.admin !== undefined;

        const botParticipant = metadata.participants.find(p =>
            (botId && areJidsSameUser(p.id, botId)) ||
            (botLid && areJidsSameUser(p.id, botLid)) ||
            (botJid && areJidsSameUser(resolveLidToJid(p.id, sock), botJid))
        );
        msgData.isBotAdmin = botParticipant?.admin !== null && botParticipant?.admin !== undefined;
    }

    const [setting] = await Setting.findOrCreate({
        where: { id: 1 },
        defaults: { is_public: true, is_register: true, is_gconly: false, is_autogpt: false, is_anticall: false }
    });

    return { user, group, setting };
};

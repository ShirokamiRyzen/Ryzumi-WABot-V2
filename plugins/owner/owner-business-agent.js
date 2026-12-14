function resolveAgent(agents, query) {
    if (!query) return null;
    const q = query.trim().toLowerCase();
    return agents.find(a => a.id.toLowerCase() === q) ||
        agents.find(a => (a.name || '').toLowerCase() === q) ||
        agents.find(a => (a.name || '').toLowerCase().includes(q));
}

export default {
    command: ['agent', 'bagent', 'assignchat'],
    category: 'owner',
    description: 'Mengelola penugasan chat WhatsApp Business ke agent (fitur Baileys v7.2.2).',
    isOwner: true,

    async execute(sock, m, msgData) {
        const { args, remoteJid, commandName, messageContent } = msgData;
        const prefix = messageContent?.[0] || '.';
        const cmd = commandName || 'agent';
        const action = (args[0] || '').toLowerCase();

        if (!action || action === 'help') {
            return msgData.reply(
                `╭─「 *WHATSAPP BUSINESS AGENT* 」\n` +
                `│ Kelola penugasan chat ke agent bisnis~\n` +
                `╰─────────────┈\n\n` +
                `*Daftar Perintah:*\n` +
                `• \`${prefix + cmd} list\` — Lihat semua agent\n` +
                `• \`${prefix + cmd} info [target]\` — Cek agent pada chat\n` +
                `• \`${prefix + cmd} chats <id/nama>\` — Lihat chat milik agent\n` +
                `• \`${prefix + cmd} assign <id/nama> [target]\` — Tugaskan chat ke agent\n` +
                `• \`${prefix + cmd} unassign [target]\` — Hapus penugasan chat\n\n` +
                `_Catatan: Fitur ini memerlukan akun WhatsApp Business dengan multi-agent aktif yaa kak~_ (๑>ᴗ<๑)`
            );
        }

        try {
            if (action === 'list') {
                const agents = await sock.getAgents();
                if (!agents?.length) {
                    return msgData.reply('Belum ada agent WhatsApp Business yang terdaftar di akun ini kak~ (｡•́︿•̀｡)');
                }

                const lines = agents.map((a, i) => {
                    const flags = [
                        a.isMe ? 'ini saya' : null,
                        a.deleted ? 'dihapus' : null
                    ].filter(Boolean).join(', ');
                    return `${i + 1}. *${a.name || 'Tanpa Nama'}*${flags ? ` (${flags})` : ''}\n   ID: \`${a.id}\` | Device: \`${a.deviceId}\``;
                });

                return msgData.reply(
                    `Horeee! Ini daftar agent WhatsApp Business-nya kak~ (˶˃ ᵕ ˂˶)\n\n${lines.join('\n')}`
                );
            }

            if (action === 'info') {
                const targetJid = msgData.parseTargetJid() || remoteJid;
                const assigned = await sock.getChatAssignment(targetJid);
                if (!assigned) {
                    return msgData.reply(`Chat \`${targetJid}\` saat ini belum ditugaskan ke agent mana pun kak~ (｡•́︿•̀｡)`);
                }

                return msgData.reply(
                    `Info penugasan chat \`${targetJid}\`~ (๑>ᴗ<๑)\n\n` +
                    `• *Agent:* ${assigned.name || 'Tanpa Nama'}\n` +
                    `• *ID:* \`${assigned.id}\`\n` +
                    `• *Device ID:* \`${assigned.deviceId}\``
                );
            }

            if (action === 'chats') {
                const query = args.slice(1).join(' ').trim();
                if (!query) {
                    return msgData.reply(`Masukkan ID atau nama agent-nya dulu yaa kak~ Contoh: \`${prefix + cmd} chats <id/nama>\` (｡•́︿•̀｡)`);
                }

                const agents = await sock.getAgents();
                const agent = resolveAgent(agents, query);
                const targetAgent = agent || query;
                const chats = await sock.getAssignedChats(targetAgent);

                if (!chats?.length) {
                    return msgData.reply(`Agent *${agent?.name || query}* belum punya chat yang ditugaskan nih kak~ (｡•́︿•̀｡)`);
                }

                const list = chats.map((jid, i) => `${i + 1}. \`${jid}\``).join('\n');
                return msgData.reply(
                    `Daftar chat untuk agent *${agent?.name || query}* (${chats.length} chat)~ (˶˃ ᵕ ˂˶)\n\n${list}`
                );
            }

            if (action === 'assign') {
                const query = args[1];
                if (!query) {
                    return msgData.reply(`Sebutkan ID atau nama agent-nya dulu kak~ Contoh: \`${prefix + cmd} assign <id/nama>\` (｡•́︿•̀｡)`);
                }

                const agents = await sock.getAgents();
                const agent = resolveAgent(agents, query);
                const targetAgent = agent || query;

                const targetJid = msgData.parseTargetJid() || remoteJid;

                await sock.assignChat(targetJid, targetAgent);
                return msgData.reply(
                    `Yatta! Chat \`${targetJid}\` berhasil ditugaskan ke agent *${agent?.name || query}*~ (˶˃ ᵕ ˂˶)`
                );
            }

            if (action === 'unassign') {
                const targetJid = msgData.parseTargetJid() || remoteJid;

                await sock.unassignChat(targetJid);
                return msgData.reply(
                    `Selesai! Penugasan agent pada chat \`${targetJid}\` berhasil dihapus yaa kak~ (๑>ᴗ<๑)`
                );
            }

            return msgData.reply(`Perintah \`${action}\` tidak dikenal kak~ Ketik \`${prefix + cmd}\` untuk melihat panduan yaa (｡•́︿•̀｡)`);
        } catch (error) {
            console.error('Error in owner-business-agent plugin:', error);
            return msgData.reply(`Waaa gomenasai kak, gagal memproses perintah agent: ${error.message || 'Terjadi kesalahan'}.. (｡T ω T｡)`);
        }
    }
};

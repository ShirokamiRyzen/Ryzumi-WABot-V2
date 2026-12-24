import {
    createCallManager,
    createUdpDialer,
    createAudioPlayer,
    createAudioResource,
    createVideoPlayer,
    createVideoResource,
    CallStatus,
    entersState
} from 'baileys-voip';

const VOIP_ATTACHED = Symbol.for('ryzumi.sock.voip');
const callPlayers = new WeakMap();

/**
 * Attach baileys-voip CallManager to a Baileys socket.
 * Accessible via `sock.voip` or `getCallManager(sock)`.
 * Automatically cleans up on socket close to prevent listener leaks on reconnect.
 * @param {import('baileys').WASocket} sock
 */
export const attachVoip = (sock, options = {}) => {
    if (!sock || sock[VOIP_ATTACHED]) return sock?.voip || null;

    const useUdpDialer = options.useUdpDialer ?? (process.env.VOIP_USE_UDP_DIALER === 'true');
    const manager = createCallManager(sock, useUdpDialer ? { dialRelay: createUdpDialer() } : undefined);

    manager.on('error', (err) => {
        console.error('[VoIP] Engine error:', err?.message || err);
    });

    manager.on('incoming', async (offer) => {
        try {
            const { plugins } = await import('./hot-reload.js');
            for (const plugin of plugins) {
                if (typeof plugin.onIncomingVoipCall === 'function') {
                    await plugin.onIncomingVoipCall(sock, offer, manager);
                }
            }
        } catch (err) {
            console.error('[VoIP] Incoming handler error:', err?.message || err);
        }
    });

    const onConnectionUpdate = ({ connection }) => {
        if (connection === 'close') {
            sock.ev.off('connection.update', onConnectionUpdate);
            manager.destroy();
            delete sock[VOIP_ATTACHED];
        }
    };
    sock.ev.on('connection.update', onConnectionUpdate);

    sock[VOIP_ATTACHED] = manager;
    sock.voip = manager;
    return manager;
};

/**
 * Get the CallManager attached to the socket (attaching if needed).
 * @param {import('baileys').WASocket} sock
 */
export const getCallManager = (sock) => {
    if (!sock) return null;
    return sock.voip || sock[VOIP_ATTACHED] || attachVoip(sock);
};

/**
 * Play an audio file path or readable stream into an active VoIP call.
 * @param {import('baileys-voip').Call} call
 * @param {string | import('node:stream').Readable} source
 */
export const playAudioInCall = (call, source) => {
    let player = callPlayers.get(call);
    if (!player) {
        player = createAudioPlayer();
        call.subscribe(player);
        callPlayers.set(call, player);
    }

    const resource = createAudioResource(source);
    player.play(resource);
    return { player, resource };
};

export {
    CallStatus,
    entersState,
    createUdpDialer,
    createAudioPlayer,
    createAudioResource,
    createVideoPlayer,
    createVideoResource
};

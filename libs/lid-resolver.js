import fs from 'fs';
import path from 'path';
import { isJidGroup, isLidUser, isPnUser, jidDecode, jidNormalizedUser } from 'baileys';

// Cache in-memory untuk LID mapping agar tidak perlu baca disk berulang kali
export const lidCache = new Map();

/**
 * Menyelesaikan LID (Linked Device ID) ke JID nomor telepon secara sinkron.
 */
export const resolveLidToJid = (jid, sock) => {
    if (!jid) return jid;
    if (isPnUser(jid) || isJidGroup(jid)) return jid;
    if (!isLidUser(jid)) return jid;

    const lidUser = jidDecode(jid)?.user;
    if (!lidUser) return jid;

    if (lidCache.has(lidUser)) {
        return lidCache.get(lidUser);
    }

    // Cek cache memori Baileys signalRepository secara sinkron
    try {
        const cachedPn = sock?.signalRepository?.lidMapping?.mappingCache?.get(`lid:${lidUser}`);
        if (cachedPn) {
            const resolvedJid = `${cachedPn}@s.whatsapp.net`;
            lidCache.set(lidUser, resolvedJid);
            return resolvedJid;
        }
    } catch {
        // Abaikan error pembacaan cache
    }

    // Fallback: cek file reverse mapping yang disimpan Baileys di folder auth
    const mappingFile = path.join(process.cwd(), 'sessions', `lid-mapping-${lidUser}_reverse.json`);
    try {
        if (fs.existsSync(mappingFile)) {
            const phoneStr = JSON.parse(fs.readFileSync(mappingFile, 'utf-8'));
            if (phoneStr) {
                const resolvedJid = `${phoneStr}@s.whatsapp.net`;
                lidCache.set(lidUser, resolvedJid);
                return resolvedJid;
            }
        }
    } catch (err) {
        console.error('[LID Resolver] Gagal membaca mapping file:', err.message);
    }

    return jid;
};

/**
 * Menyelesaikan LID ke JID nomor telepon secara asinkron menggunakan API resmi Baileys lidMapping.
 */
export const resolveLidToJidAsync = async (jid, sock) => {
    const syncResolved = resolveLidToJid(jid, sock);
    if (!syncResolved || !isLidUser(syncResolved) || !sock?.signalRepository?.lidMapping) {
        return syncResolved;
    }

    try {
        const pn = await sock.signalRepository.lidMapping.getPNForLID(syncResolved);
        if (pn) {
            const resolvedJid = jidNormalizedUser(pn);
            const lidUser = jidDecode(syncResolved)?.user;
            if (lidUser) lidCache.set(lidUser, resolvedJid);
            return resolvedJid;
        }
    } catch (err) {
        console.error('[LID Resolver] Gagal resolve LID secara async:', err.message);
    }

    return syncResolved;
};

/**
 * Mendaftarkan pasangan LID <-> PN melalui API resmi Baileys storeLIDPNMappings.
 */
export const registerLidPnMapping = async (sock, lidJid, phoneJid) => {
    if (!lidJid || !phoneJid) return;

    const normalizedLid = jidNormalizedUser(lidJid);
    const normalizedPn = jidNormalizedUser(phoneJid);
    const lidUser = jidDecode(normalizedLid)?.user;
    if (lidUser) lidCache.set(lidUser, normalizedPn);

    if (sock?.signalRepository?.lidMapping?.storeLIDPNMappings) {
        try {
            await sock.signalRepository.lidMapping.storeLIDPNMappings([
                { lid: normalizedLid, pn: normalizedPn }
            ]);
        } catch {
            // Abaikan jika penyimpanan gagal
        }
    }
};

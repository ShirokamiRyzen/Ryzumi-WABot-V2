import { normalizeMessageContent, getContentType } from 'baileys';

export const unwrapMessage = (msg) => {
    if (!msg) return {};
    return normalizeMessageContent(msg) || {};
};

export const getMessageType = (msg) => {
    if (!msg) return '';
    return getContentType(msg) || Object.keys(msg)[0] || '';
};

export const getMessageContent = (msg, messageType) => {
    if (!msg) return '';
    if (messageType === 'conversation') return msg.conversation || '';
    if (messageType === 'extendedTextMessage') return msg.extendedTextMessage?.text || '';
    if (messageType === 'imageMessage') return msg.imageMessage?.caption || '';
    if (messageType === 'videoMessage') return msg.videoMessage?.caption || '';
    if (messageType === 'documentMessage') return msg.documentMessage?.caption || '';

    // Support for Buttons & Interactive Messages
    if (messageType === 'buttonsResponseMessage') return msg.buttonsResponseMessage?.selectedButtonId || '';
    if (messageType === 'listResponseMessage') return msg.listResponseMessage?.singleSelectReply?.selectedRowId || '';
    if (messageType === 'templateButtonReplyMessage') return msg.templateButtonReplyMessage?.selectedId || '';
    if (messageType === 'interactiveResponseMessage') {
        try {
            const body = JSON.parse(msg.interactiveResponseMessage.nativeFlowResponseMessage?.paramsJson || '{}');
            return body.id || '';
        } catch {
            return '';
        }
    }

    return '';
};

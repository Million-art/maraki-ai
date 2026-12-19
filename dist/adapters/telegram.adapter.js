import dotenv from 'dotenv';
import { Bot } from 'grammy';
import { startCommand } from '../commands/start.command.js';
import { grammarCommand } from '../commands/grammar.command.js';
import { lessonCommand } from '../commands/lesson.comand.js';
import { chatMode, handleChatConversation, startChatConversation } from '../commands/chat.command.js';
import { levelCommand } from '../commands/level.command.js';
import { referralCommand } from '../commands/referral.command.js';
import { helpCommand } from '../commands/help.command.js';
import { translationCommand, handleTranslation, startTranslation } from '../commands/translation.command.js';
import { usageCommand } from '../commands/usage.command.js';
import { quizCommand, handleQuizAnswer } from '../commands/quiz.command.js';
import { adminStatusCommand, adminIntelligenceCommand, handleAdminCallback } from '../commands/admin.command.js';
import { handlePaymentCommand, handleReceiptVerification } from '../commands/payment.command.js';
import { challengeCommand } from '../commands/challenge.command.js';
import { pronounceCommand, pronounceRetry, handleVoiceMessage } from '../commands/pronounce.command.js';
import { handleSurvey1, handleSurvey2, awaitingSurveyTextUsers } from '../commands/survey.command.js';
import { updateUserLevel } from '../services/user.service.js';
import { setSession, getSession } from '../utils/redis.js';
import { redis } from '../utils/redis.js';
import { notifyAdminOnError, ADMIN_TELEGRAM_ID } from '../utils/admin-notify.util.js';
import { setNotifyPreference } from '../utils/daily-notify.util.js';
import { handlePaymentSelection } from '../commands/payment.command.js';
import { generateAndSendLesson } from '../commands/lesson.comand.js';
import { handleAdminFollowupAction, trackNewUser, isAdminUser, sendAdminNotification } from '../utils/analytics.util.js';
import { apiService } from '../services/api.service.js';
import { checkRateLimit, escapeHtml, extractAlertUserId } from '../utils/security.util.js';
import { looksLikePaymentReference, extractPaymentReference } from '../utils/payment-reference.util.js';
import { getAdminTelegramIds } from '../utils/analytics.util.js';
import { InlineKeyboard } from 'grammy';
dotenv.config();
const bot_token = process.env.DEV_BOT_TOKEN || process.env.TOKEN || process.env.TKN || process.env.BOT_TOKEN;
if (!bot_token) {
    throw new Error('TOKEN is not defined in .env (Set DEV_BOT_TOKEN, TOKEN, TKN, or BOT_TOKEN)');
}
export const bot = new Bot(bot_token);
// Global per-user deduplication lock map for single-instance
const userActionLocks = new Set();
// Global middleware for continuous typing indicator & duplicate request suppression
bot.use(async (ctx, next) => {
    if (!ctx.from) {
        return next();
    }
    // Automatically detect and notify admin of brand-new users on their very first action
    // (whether /start, inline button click, or direct message)
    trackNewUser(ctx).catch((err) => {
        console.error('Error in trackNewUser middleware:', err);
    });
    if (ctx.callbackQuery) {
        console.log(`[Bot Callback Query] User ${ctx.from.id} clicked: ${ctx.callbackQuery.data}`);
    }
    else if (ctx.message?.text) {
        // Don't log message contents (payment references, personal info); log size only.
        const t = ctx.message.text;
        const label = t.startsWith('/') ? t.split(' ')[0] : `<text ${t.length} chars>`;
        console.log(`[Bot Text Message] User ${ctx.from.id} sent: ${label}`);
    }
    // Answer callback queries immediately to prevent Telegram from auto-retrying unacknowledged requests
    if (ctx.callbackQuery) {
        try {
            await ctx.answerCallbackQuery();
        }
        catch (e) { }
    }
    // Per-user flood protection (protects Gemini / backend spend). Admins are exempt.
    if (!isAdminUser(ctx.from.id) && (ctx.message || ctx.callbackQuery)) {
        const allowed = await checkRateLimit(`updates:${ctx.from.id}`, 30, 60);
        if (!allowed) {
            return;
        }
    }
    const userId = ctx.from.id;
    const actionName = ctx.callbackQuery?.data
        ? ctx.callbackQuery.data
        : (ctx.message?.text && ctx.message.text.startsWith('/'))
            ? ctx.message.text.split(' ')[0]
            : null;
    const updateKey = actionName ? `action_${userId}_${actionName}` : null;
    // 1. Atomic Redis Distributed Lock: held while the handler runs (60s safety TTL), then
    //    shortened to a 3s double-tap guard so users can repeat an action right after.
    const redisLockKey = actionName ? `lock:user_action:${userId}:${actionName}` : null;
    const releaseRedisLock = async () => {
        if (!redisLockKey)
            return;
        try {
            if (redis.isOpen)
                await redis.expire(redisLockKey, 3);
        }
        catch (e) { }
    };
    if (redisLockKey) {
        try {
            if (redis.isOpen) {
                const acquired = await redis.set(redisLockKey, 'locked', { NX: true, EX: 60 });
                if (!acquired) {
                    return; // Suppress duplicate execution from concurrent processes or retries
                }
            }
        }
        catch (e) { }
    }
    // 2. In-Memory Fallback Lock
    if (updateKey && userActionLocks.has(updateKey)) {
        if (ctx.callbackQuery) {
            try {
                await ctx.answerCallbackQuery();
            }
            catch (e) { }
        }
        return;
    }
    if (updateKey) {
        userActionLocks.add(updateKey);
    }
    if (ctx.chat?.id) {
        const chatId = ctx.chat.id;
        try {
            await ctx.api.sendChatAction(chatId, 'typing');
        }
        catch (e) { }
        const interval = setInterval(async () => {
            try {
                await ctx.api.sendChatAction(chatId, 'typing');
            }
            catch (e) { }
        }, 4000);
        try {
            await next();
        }
        finally {
            clearInterval(interval);
            if (updateKey) {
                userActionLocks.delete(updateKey);
            }
            await releaseRedisLock();
        }
    }
    else {
        try {
            await next();
        }
        finally {
            if (updateKey) {
                userActionLocks.delete(updateKey);
            }
            await releaseRedisLock();
        }
    }
});
// COMMANDS
bot.command('start', startCommand);
bot.command('grammar', grammarCommand);
bot.command('lesson', lessonCommand);
bot.command('level', levelCommand);
bot.command('referral_link', referralCommand);
bot.command('referral', referralCommand);
bot.command('hack', referralCommand);
bot.command('hack_bot', referralCommand);
bot.command('translation', translationCommand);
bot.command('help', helpCommand);
bot.command('usage', usageCommand);
bot.command('quiz', quizCommand);
bot.command('challenge', challengeCommand);
bot.command('daily_challenge', challengeCommand);
bot.command(['speak', 'pronounce'], pronounceCommand);
bot.command('pay', handlePaymentCommand);
bot.command('subscribe', handlePaymentCommand);
bot.command('admin_status', adminStatusCommand);
bot.command(['intel', 'digest', 'admin_intel'], adminIntelligenceCommand);
// Stop daily challenge notifications
bot.command('stop_daily', async (ctx) => {
    if (!ctx.from)
        return;
    await setNotifyPreference(ctx.from.id, 'no');
    await ctx.reply(`🔕 <b>Daily challenge notifications stopped.</b>\n\nYou can always re-enable them by clicking <b>🔥 Daily Challenge</b> and opting in again.`, { parse_mode: 'HTML' });
});
// Admins get file IDs back for any media they send (used to set up broadcast media).
// Everyone else is a learner: a photo or PDF is almost always a payment receipt
// (screenshots and CBE PDF receipts are how most people share proof of transfer).
async function replyWithFileId(ctx, label, fileId) {
    console.log(`[Media] ${label} file_id from admin ${ctx.from?.id}: ${fileId}`);
    await ctx.reply(`${label}\n\n<code>${fileId}</code>`, { parse_mode: 'HTML' });
}
async function forwardReceiptToAdmins(ctx, kind, fileId) {
    const user = ctx.from;
    if (!(await checkRateLimit(`receipt_media:${user.id}`, 5, 60 * 60))) {
        await ctx.reply('⏳ ብዙ ፋይሎች ልከዋል። እባክዎን ትንሽ ቆይተው ይሞክሩ። (Too many uploads — please wait a little.)');
        return;
    }
    const session = await getSession(user.id);
    const tier = session?.selectedTier || 'monthly';
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'User';
    const username = user.username ? `@${user.username}` : 'No username';
    // Plain "User ID: <id>" line: extractAlertUserId reads it when an admin replies to this message.
    const caption = `🧾 <b>Receipt screenshot / file from user</b>\n\n` +
        `🆔 <b>User ID:</b> <code>${user.id}</code>\n` +
        `👤 <b>From:</b> ${escapeHtml(name)} (${escapeHtml(username)})\n` +
        `📦 <b>Selected plan:</b> ${escapeHtml(tier)}\n\n` +
        `Check the amount, then approve below or reply to this message.`;
    const keyboard = new InlineKeyboard()
        .text('⚡ 1 Week', `admin_approve_${user.id}_weekly`)
        .text('🌟 1 Month', `admin_approve_${user.id}_monthly`)
        .row()
        .text('🔥 3 Months', `admin_approve_${user.id}_quarterly`)
        .text('🚀 1 Year', `admin_approve_${user.id}_yearly`);
    let delivered = false;
    for (const adminId of getAdminTelegramIds()) {
        try {
            const opts = { caption, parse_mode: 'HTML', reply_markup: keyboard };
            if (kind === 'photo')
                await ctx.api.sendPhoto(adminId, fileId, opts);
            else
                await ctx.api.sendDocument(adminId, fileId, opts);
            delivered = true;
        }
        catch (err) {
            console.error(`[Receipt Media] Failed to forward to admin ${adminId}:`, err?.message || err);
        }
    }
    const tip = `💡 <b>ፈጣኑ መንገድ:</b> ከCBE / Dashen / Telebirr የመጣውን SMS ወይም የደረሰኝ ሊንክ (link) እዚሁ ፔስት ያድርጉ — በሰከንዶች ውስጥ በራስ-ሰር ይረጋገጣል።\n` +
        `<i>Faster: paste the receipt link or bank SMS here and it is verified automatically.</i>`;
    await ctx.reply(delivered
        ? `✅ <b>ፋይልዎ ደርሶናል!</b> የድጋፍ ቡድናችን ተመልክቶ በቅርቡ VIPዎን ያነቃል።\n<i>We received your file; our team will review it and activate your VIP shortly.</i>\n\n${tip}`
        : `⚠️ ፋይሉን አሁን መላክ አልተቻለም።\n\n${tip}`, { parse_mode: 'HTML' });
}
bot.on('message:photo', async (ctx) => {
    const photos = ctx.message.photo;
    const fileId = photos[photos.length - 1]?.file_id;
    if (!fileId)
        return;
    if (isAdminUser(ctx.from.id))
        return replyWithFileId(ctx, '📸 <b>Here is the PHOTO file_id:</b>', fileId);
    await forwardReceiptToAdmins(ctx, 'photo', fileId);
});
bot.on('message:document', async (ctx) => {
    const doc = ctx.message.document;
    const fileName = doc.file_name || 'file';
    const mimeType = doc.mime_type || '';
    if (isAdminUser(ctx.from.id)) {
        const isGif = fileName.toLowerCase().endsWith('.gif') || mimeType.includes('gif');
        const header = isGif ? '🎬 <b>Here is the file_id for this GIF:</b>' : `📄 <b>Here is the file_id for ${escapeHtml(fileName)}:</b>`;
        return replyWithFileId(ctx, header, doc.file_id);
    }
    if (mimeType === 'application/pdf' || mimeType.startsWith('image/')) {
        await forwardReceiptToAdmins(ctx, 'document', doc.file_id);
        return;
    }
    await ctx.reply('📎 ይህንን ፋይል መክፈት አልችልም። ለክፍያ ማረጋገጫ የደረሰኝ ሊንክ፣ SMS ወይም screenshot ይላኩ።\n<i>I can\'t open this file. For payment, send the receipt link, SMS or a screenshot.</i>', { parse_mode: 'HTML' });
});
// Voice notes: scored in "Say it after Maraki" pronunciation practice, otherwise a hint.
bot.on(['message:voice', 'message:audio'], handleVoiceMessage);
bot.on('message:animation', async (ctx) => {
    if (!isAdminUser(ctx.from.id))
        return;
    await replyWithFileId(ctx, '🎬 <b>Here is the file_id for this GIF:</b>', ctx.message.animation.file_id);
});
bot.on('message:video', async (ctx) => {
    if (!isAdminUser(ctx.from.id))
        return;
    await replyWithFileId(ctx, '🎥 <b>Here is the exact VIDEO file_id:</b>', ctx.message.video.file_id);
});
// Catch all text messages
bot.on('message:text', async (ctx) => {
    if (!ctx.from)
        return;
    const text = ctx.message.text;
    // 1. Admin 2-Way Live Relay: Handle Admin replying to user support messages
    if (isAdminUser(ctx.from.id)) {
        if (text.startsWith('/reply ')) {
            const parts = text.split(' ');
            const targetId = parseInt(parts[1], 10);
            const replyContent = parts.slice(2).join(' ');
            if (targetId && replyContent) {
                try {
                    await bot.api.sendMessage(targetId, `💬 <b>Maraki Support Team:</b>\n\n${escapeHtml(replyContent)}`, { parse_mode: 'HTML' });
                    await ctx.reply(`✅ Reply delivered to user \`${targetId}\`!`, { parse_mode: 'Markdown' });
                    return;
                }
                catch (err) {
                    await ctx.reply(`❌ Failed to send: ${err.message}`);
                    return;
                }
            }
        }
        if (ctx.message.reply_to_message?.text || ctx.message.reply_to_message?.caption) {
            const parentText = ctx.message.reply_to_message.text || ctx.message.reply_to_message.caption || '';
            const targetId = extractAlertUserId(parentText);
            if (targetId) {
                try {
                    await bot.api.sendMessage(targetId, `💬 <b>Maraki Support Team:</b>\n\n${escapeHtml(text)}`, { parse_mode: 'HTML' });
                    await ctx.reply(`✅ Reply delivered to user \`${targetId}\`!`, { parse_mode: 'Markdown' });
                    return;
                }
                catch (err) {
                    await ctx.reply(`❌ Delivery failed: ${err.message}`);
                    return;
                }
            }
        }
    }
    // Handle custom text feedback from survey "Something else" selection
    if (awaitingSurveyTextUsers.has(ctx.from.id)) {
        awaitingSurveyTextUsers.delete(ctx.from.id);
        const customReason = text.trim();
        console.log(`\n======================================================`);
        console.log(`💬 [USER CUSTOM SURVEY FEEDBACK RECEIVED]`);
        console.log(`👤 Telegram ID: ${ctx.from.id}`);
        console.log(`✍️ Feedback Text: "${customReason}"`);
        console.log(`======================================================\n`);
        // Save custom feedback to backend
        apiService.saveSurveyStep2(ctx.from.id, `other: ${customReason}`).catch((err) => {
            console.error('[Survey Custom Text Save ERROR]:', err?.message);
        });
        await ctx.reply("🎉 Thank you so much for sharing your detailed feedback! We've saved your response.");
        return;
    }
    const session = await getSession(ctx.from.id);
    // Handle session modes
    if (session?.mode === 'support_chat') {
        await setSession(ctx.from.id, { ...session, mode: undefined });
        const user = ctx.from;
        const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'User';
        const username = user.username ? `@${user.username}` : 'No username';
        // HTML + escaping: user-controlled names/messages with _ * ` must not break delivery.
        const supportAlert = `📩 <b>New In-Bot Support Message</b>\n\n` +
            `🆔 <b>User ID:</b> <code>${user.id}</code>\n` +
            `👤 <b>From:</b> ${escapeHtml(name)} (${escapeHtml(username)})\n\n` +
            `💬 <b>Message:</b>\n${escapeHtml(text)}\n\n` +
            `👇 <b>To reply, simply use Telegram's Reply feature on this message!</b>`;
        await sendAdminNotification(ctx, supportAlert, { parse_mode: 'HTML' });
        await ctx.reply(`✅ *Support message sent!* Our team will reply to you directly inside this bot chat.`, { parse_mode: 'Markdown' });
        return;
    }
    else if (session?.mode === 'awaiting_receipt' || looksLikePaymentReference(text)) {
        // Receipt links / bank SMS are recognised in any mode except support chat (handled above),
        // so a support question that merely mentions "Telebirr" reaches a human instead.
        if (session?.mode === 'awaiting_receipt') {
            await setSession(ctx.from.id, { ...session, mode: undefined });
        }
        await handleReceiptVerification(ctx, extractPaymentReference(text));
        return;
    }
    else if (session?.mode === 'lesson' || session?.mode === 'lesson_awaiting_topic') {
        const { handleLessonResponse } = await import('../commands/lesson.comand.js');
        await handleLessonResponse(ctx);
    }
    else if (session?.mode === 'lesson_followup') {
        const { handleLessonFollowup } = await import('../commands/lesson.comand.js');
        await handleLessonFollowup(ctx);
    }
    else if (session?.mode === 'chat_conversation') {
        await handleChatConversation(ctx);
    }
    else if (session?.mode === 'translation') {
        await handleTranslation(ctx);
    }
    else {
        if (text?.startsWith('/')) {
            await ctx.reply(`❓ Unknown command: "${text}"\n\n` +
                `Here are the available commands:\n` +
                `/start - Main Menu\n` +
                `/pay - 💳 Subscription & Bank Transfer\n` +
                `/grammar - 🧹 Correct your sentence\n` +
                `/lesson - ✨ Learn English\n` +
                `/quiz - 🧠 Take a quiz\n` +
                `/translation - 🌐 Amharic to English translation\n` +
                `/speak - 🗣️ Pronunciation practice (voice note)\n` +
                `/referral_link - 🔗 Get your referral link\n` +
                `/level - 📊 Check your level\n` +
                `/usage - 📊 Check usage limits\n` +
                `/help - ❓ Get help\n\n` +
                `Or paste your CBE/Dashen receipt link here to activate Maraki VIP! 🚀`);
        }
        else {
            await chatMode(ctx);
        }
    }
});
// Callback query handler for buttons
bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data;
    if (!ctx.from) {
        return ctx.answerCallbackQuery('⚠️ Could not get your Telegram ID.');
    }
    try {
        await ctx.answerCallbackQuery();
    }
    catch (e) { }
    if (['beginner', 'intermediate', 'advanced'].includes(data)) {
        let newLevel = 'beginner';
        switch (data) {
            case 'beginner':
                newLevel = 'beginner';
                break;
            case 'intermediate':
                newLevel = 'intermediate';
                break;
            case 'advanced':
                newLevel = 'advanced';
                break;
        }
        try {
            await updateUserLevel(ctx.from.id, newLevel);
            const formattedLevel = newLevel.toUpperCase();
            await ctx.reply(`🎯 <b>English Level Updated!</b>\n\n` +
                `Your level is now set to <b>${formattedLevel}</b>. All future AI quizzes, lessons, and daily challenges will adapt to your new difficulty! 🚀`, { parse_mode: 'HTML' });
            // Re-render level progress dashboard to visually reflect the change
            await levelCommand(ctx);
        }
        catch (error) {
            await ctx.reply('❌ Failed to update level. Please try again.');
        }
    }
    else {
        switch (data) {
            case 'check_channel_join':
                const { checkChannelMembership } = await import('../utils/channel-check.util.js');
                const isMember = await checkChannelMembership(ctx);
                if (isMember) {
                    try {
                        await ctx.deleteMessage();
                    }
                    catch (e) { }
                    await ctx.reply("✅ *ስለተቀላቀሉን እናመሰግናለን!* አሁን Maraki AIን ሙሉ በሙሉ መጠቀም ይችላሉ።", { parse_mode: 'Markdown' });
                    const { startCommand } = await import('../commands/start.command.js');
                    await startCommand(ctx);
                }
                break;
            case 'subscribe':
            case 'pay':
                await handlePaymentCommand(ctx);
                break;
            case 'pay_weekly':
            case 'pay_monthly':
            case 'pay_quarterly':
            case 'pay_yearly':
                await handlePaymentSelection(ctx, data);
                break;
            case 'submit_receipt_prompt':
                await setSession(ctx.from.id, { mode: 'awaiting_receipt', timestamp: Date.now(), userId: ctx.from.id });
                await ctx.reply(`🧾 *Submit Your Payment Receipt*\n\n` +
                    `Please paste your **CBE, Dashen, or Telebirr receipt link** (or transaction reference number) directly in this chat below:\n\n` +
                    `*Supported Link Examples:*\n` +
                    `• \`https://receipts.dashenbanksc.com/receipt/XXXXX\`\n` +
                    `• \`https://mbreciept.cbe.com.et/v2-XXXXXX\`\n` +
                    `• \`https://transactioninfo.ethiotelecom.et/receipt/XXXXX\`\n` +
                    `• Transaction Reference: \`XXXXX\`\n\n` +
                    `📱 You can also paste the *whole SMS* from CBE / Telebirr, or send a *screenshot* of the receipt.\n` +
                    `ሙሉውን የባንክ SMS ፔስት ማድረግ ወይም የደረሰኙን screenshot መላክ ይችላሉ።\n\n` +
                    `⚡ Our automated system will verify your receipt with the bank network instantly!`, { parse_mode: 'Markdown' });
                break;
            case 'contact_support':
                await setSession(ctx.from.id, { mode: 'support_chat', timestamp: Date.now(), userId: ctx.from.id });
                await ctx.reply(`💬 *Maraki Customer Support*\n\n` +
                    `Please type your question or support request below.\n` +
                    `Our support team will reply directly to you inside this bot chat! 🚀`, { parse_mode: 'Markdown' });
                break;
            case 'grammar':
                await setSession(ctx.from.id, { menu: data, timestamp: Date.now(), userId: ctx.from.id });
                await grammarCommand(ctx);
                break;
            case 'lesson':
            case 'lesson_back_to_parts':
            case 'lesson_next':
                await setSession(ctx.from.id, { mode: 'lesson', timestamp: Date.now(), userId: ctx.from.id });
                await lessonCommand(ctx);
                break;
            case 'back_to_main': {
                const { startCommand } = await import('../commands/start.command.js');
                await startCommand(ctx);
                break;
            }
            case 'lesson_start_rec': {
                const session = await getSession(ctx.from.id);
                const topic = session?.recommendedTopic || 'General English';
                await generateAndSendLesson(ctx, topic);
                break;
            }
            case 'lesson_custom_input': {
                const existingSession = await getSession(ctx.from.id) || {};
                await setSession(ctx.from.id, { ...existingSession, mode: 'lesson_awaiting_topic', timestamp: Date.now(), userId: ctx.from.id });
                await ctx.reply('✏️ *Type Your Preferred Lesson Topic*\n\nPlease type any topic you would like to learn about today (e.g., *"Past Habits"*, *"Job Interview Intro"*, *"Phrasal Verbs"*):', { parse_mode: 'Markdown' });
                break;
            }
            case 'lesson_followup_ask': {
                const existingSession = await getSession(ctx.from.id) || {};
                await setSession(ctx.from.id, { ...existingSession, mode: 'lesson_followup', timestamp: Date.now(), userId: ctx.from.id });
                await ctx.reply('❓ *Ask a Question about this Lesson*\n\nPlease type your question below and I will explain it for you! 😊', { parse_mode: 'Markdown' });
                break;
            }
            case 'chat_conversation':
                await setSession(ctx.from.id, { mode: data, timestamp: Date.now(), userId: ctx.from.id });
                await startChatConversation(ctx);
                break;
            case 'translation':
                await setSession(ctx.from.id, { mode: data, timestamp: Date.now(), userId: ctx.from.id });
                await startTranslation(ctx);
                break;
            case 'quiz':
                await quizCommand(ctx);
                break;
            case 'level':
                await levelCommand(ctx);
                break;
            case 'referral':
            case 'referral_link':
                await referralCommand(ctx);
                break;
            case 'daily_challenge':
            case 'challenge':
                await challengeCommand(ctx);
                break;
            case 'pronounce':
            case 'pron_next':
                await pronounceCommand(ctx);
                break;
            case 'pron_retry':
                await pronounceRetry(ctx);
                break;
            case 'close':
                return ctx.deleteMessage();
            case 'admin_intel_refresh':
            case 'admin_status_refresh':
                await handleAdminCallback(ctx, data);
                return;
            default:
                if (data.startsWith('lesson_ans_')) {
                    const optIdx = parseInt(data.replace('lesson_ans_', ''), 10);
                    if (!isNaN(optIdx)) {
                        const { handleLessonAnswer } = await import('../commands/lesson.comand.js');
                        await handleLessonAnswer(ctx, optIdx);
                        return;
                    }
                }
                if (data.startsWith('admin_followup_') || data.startsWith('admin_discount_') || data.startsWith('admin_approve_')) {
                    await handleAdminFollowupAction(ctx, data);
                    return;
                }
                if (data.startsWith('quiz_answer_')) {
                    const answerIndex = parseInt(data.replace('quiz_answer_', ''), 10);
                    if (!isNaN(answerIndex)) {
                        await handleQuizAnswer(ctx, answerIndex);
                        return;
                    }
                }
                if (data.startsWith('survey1_')) {
                    await handleSurvey1(ctx, data);
                    return;
                }
                if (data.startsWith('survey2_')) {
                    await handleSurvey2(ctx, data);
                    return;
                }
                if (data.startsWith('challenge_ans_')) {
                    const isCorrect = data.startsWith('challenge_ans_correct_');
                    await ctx.reply(isCorrect ? "✅ Correct! Great job! 🎉" : "❌ Incorrect! Keep trying!");
                    return;
                }
                if (data === 'daily_notify_yes') {
                    await setNotifyPreference(ctx.from.id, 'yes');
                    await ctx.reply(`✅ <b>You're all set!</b> Your Daily Challenge will be delivered every morning.\n\nTo stop anytime, use /stop_daily.`, { parse_mode: 'HTML' });
                    return;
                }
                if (data === 'daily_notify_no') {
                    await setNotifyPreference(ctx.from.id, 'no');
                    await ctx.reply(`No problem! You can always come back and tap <b>🔥 Daily Challenge</b> anytime. 😊`, { parse_mode: 'HTML' });
                    return;
                }
                return ctx.answerCallbackQuery('❓ Unknown action.');
        }
        await ctx.answerCallbackQuery();
    }
});
export { notifyAdminOnError, ADMIN_TELEGRAM_ID };
// Global error handler for all bot operations
bot.catch(async (err) => {
    const errAny = err;
    const errorMsg = String(errAny?.error?.message || errAny?.error || err || '');
    const isBenign = errorMsg.includes('bot was blocked by the user') ||
        errorMsg.includes('query is too old') ||
        errorMsg.includes('message to edit not found') ||
        errorMsg.includes('message is not modified');
    if (isBenign) {
        console.warn(`[Benign Telegram Error Ignored]: ${errorMsg}`);
        return;
    }
    console.error(`Error while handling update ${err.ctx.update?.update_id}:`, err.error);
    await notifyAdminOnError(err.ctx, err.error, `Global Handler (Update ${err.ctx.update?.update_id})`);
});

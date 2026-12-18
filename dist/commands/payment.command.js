import { apiService } from '../services/api.service.js';
import { getSession, setSession } from '../utils/redis.js';
import { InlineKeyboard } from 'grammy';
import { isReservedPaymentReference, checkRateLimit } from '../utils/security.util.js';
import { formatDualDate } from '../utils/ethiopian-calendar.util.js';
import { trackUpgradeIntent, trackPaymentAttempt, notifyAdminPaymentError, } from '../utils/analytics.util.js';
export async function handlePaymentCommand(ctx) {
    if (!ctx.from)
        return;
    let activeNotice = '';
    try {
        const user = await apiService.getUserByTelegramId(ctx.from.id);
        if (user && (user.isMarakiPremium || user.isPremium) && user.subscriptionExpiresAt) {
            const expires = new Date(user.subscriptionExpiresAt);
            if (expires > new Date()) {
                const formattedDate = formatDualDate(expires);
                activeNotice =
                    `🌟 *ጊዜ ያልደረሰ VIP subscription አለዎት!*\n` +
                        `አሁን ላይ active የሆነ የMaraki AI VIP subscription አለዎት (እስከ *${formattedDate}* የሚያገለግል)።\n\n` +
                        `ℹ️ *የsubscription ማራዘሚያ ማሳሰቢያ፡*\n` +
                        `ክፍያ ፈጽመው በድጋሚ ከተመዘገቡ፣ አዲሱ የsubscription ጊዜዎ **በቀጥታ አሁን ካለዎት ማብቂያ ቀን ላይ ይጨመራል** (ምንም ቀን ሳያጡ subscriptionዎ ይራዘማል)! 🚀\n\n`;
            }
        }
    }
    catch (e) { }
    const keyboard = new InlineKeyboard()
        .text("⚡ 1 Week (149 ETB)", "pay_weekly")
        .row()
        .text("🌟 1 Month (550 ETB)", "pay_monthly")
        .row()
        .text("🔥 3 Months (1,299 ETB) - Save 13%", "pay_quarterly")
        .row()
        .text("🚀 1 Year (4,999 ETB) - Save 17%", "pay_yearly");
    const paymentText = `💳 *የMaraki AI VIP ክፍያ*\n\n` +
        activeNotice +
        `ያልተገደበ የMaraki AI ውይይት እና የድምጽ ልምምድ ያግኙ!\n\n` +
        `እባክዎን ከታች ከተዘረዘሩት የsubscription አማራጮች ውስጥ የሚፈልጉትን ይምረጡ፡`;
    await ctx.reply(paymentText, { parse_mode: 'Markdown', reply_markup: keyboard });
}
export async function handlePaymentSelection(ctx, data) {
    let amount = '550';
    let tierName = '🌟 1 Month VIP';
    let tierParam = 'monthly';
    if (data === 'pay_weekly') {
        amount = '149';
        tierName = '⚡ 1 Week VIP';
        tierParam = 'weekly';
    }
    else if (data === 'pay_quarterly') {
        amount = '1,299';
        tierName = '🔥 3 Months VIP';
        tierParam = 'quarterly';
    }
    else if (data === 'pay_yearly') {
        amount = '4,999';
        tierName = '🚀 1 Year VIP';
        tierParam = 'yearly';
    }
    // Track user plan selection & notify admin that user viewed payment details (CBE, Dashen, Telebirr)
    try {
        await trackUpgradeIntent(ctx, tierName, amount);
    }
    catch (e) { }
    let extensionNotice = '';
    try {
        if (ctx.from) {
            const user = await apiService.getUserByTelegramId(ctx.from.id);
            if (user && (user.isMarakiPremium || user.isPremium) && user.subscriptionExpiresAt) {
                const expires = new Date(user.subscriptionExpiresAt);
                if (expires > new Date()) {
                    extensionNotice = `\n\n🔄 *ማሳሰቢያ፡* አዲሱ ክፍያዎ የአባልነት ጊዜዎን አሁን ካለው ማብቂያ ቀን ላይ ይጨምረዋል!`;
                }
            }
            // Store selected tier in user session context
            const session = await getSession(ctx.from.id);
            await setSession(ctx.from.id, {
                ...session,
                selectedTier: tierParam,
            });
        }
    }
    catch (e) { }
    const keyboard = new InlineKeyboard().text("✅ Verify Payment / Submit Receipt", "submit_receipt_prompt");
    const text = `💳 *የመረጡት፡ ${tierName}*\n\n` +
        `🏦 *የባንክ ሂሳብ እና Telebirr ቁጥሮች፡*\n` +
        `• *CBE*: \`1000342472501\`\n` +
        `• *Dashen*: \`5427280818011\`\n` +
        `• *Telebirr*: \`0943789101\`\n` +
        `👤 ስም: *Million Mulugeta*\n` +
        `*(ኮፒ ለማድረግ አካውንት ቁጥሩን ይንኩ)*\n\n` +
        `✅ *እንዴት active ማድረግ ይቻላል?*\n` +
        `1. ከላይ ካሉት (CBE / Dashen / Telebirr) ወደ **አንዱ** ብቻ በትክክል *${amount} ETB* ያስገቡ።\n` +
        `2. ከCBE / Dashen / Telebirr የክፍያውን ሊንክ ኮፒ ያድርጉ ወይም reference ቁጥሩን ይውሰዱ።\n` +
        `3. ሊንኩን ወይም ሙሉውን SMS እዚሁ ቻት ላይ ፔስት (Paste) ያድርጉ ወይም ከታች **"Verify Payment"** ይጫኑ!\n` +
        `   ሊንክ ከሌለዎት የደረሰኙን screenshot ይላኩ — የድጋፍ ቡድናችን ያረጋግጣል።\n\n` +
        `⚡ ክፍያዎ በሰከንዶች ውስጥ ተረጋግጦ active ይሆናል!${extensionNotice}`;
    try {
        await ctx.deleteMessage();
    }
    catch (e) {
        console.error('Could not delete old message', e);
    }
    try {
        await ctx.replyWithVideo('BAACAgQAAxkBAAEuCaxqjsa0t8CAZaOHJxgXU5PFPxiqrgACTyAAAvQHeFB5Dq2OIDLt1T0E', {
            caption: text,
            parse_mode: 'Markdown',
            reply_markup: keyboard
        });
    }
    catch (mediaError) {
        console.error('Failed to send payment video, falling back to text:', mediaError);
        await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
    }
}
export async function handleReceiptVerification(ctx, referenceText) {
    if (!ctx.from)
        return;
    const telegramId = ctx.from.id;
    // System-only references (admin overrides) can never be submitted by a user.
    if (isReservedPaymentReference(referenceText)) {
        console.warn(`[Payment] Blocked reserved reference from user ${telegramId}`);
        await ctx.reply('❌ Invalid payment reference. Please paste the receipt link or transaction ID from your bank.');
        return;
    }
    // Each check hits the bank network: cap it to stop brute-forcing references.
    if (!(await checkRateLimit(`payment_verify:${telegramId}`, 5, 15 * 60))) {
        await ctx.reply('⏳ Too many verification attempts. Please wait 15 minutes and try again, or contact support.');
        return;
    }
    await ctx.reply(`🔄 *Verifying your bank receipt with the bank network... Please wait...*`, {
        parse_mode: 'Markdown',
    });
    try {
        let tier = 'monthly';
        try {
            const { getSession } = await import('../utils/redis.js');
            const session = await getSession(telegramId);
            if (session?.selectedTier) {
                tier = session.selectedTier;
            }
        }
        catch (e) { }
        const result = await apiService.verifyBankPayment(telegramId, referenceText, tier);
        // Track payment attempt and notify admin
        try {
            await trackPaymentAttempt(ctx, referenceText, result);
        }
        catch (e) { }
        if (result.success) {
            const amountPaid = Number(result.result?.amount) || 550;
            const durationText = durationLabelForAmount(amountPaid);
            const wasExtended = result.wasExtended;
            const headerTitle = wasExtended
                ? '🎉 *የአባልነት ጊዜዎ በተሳካ ሁኔታ ተራዝሟል!*'
                : '🎉 *ክፍያዎ በተሳካ ሁኔታ ተረጋግጧል!*';
            const newExpiry = result.user?.subscriptionExpiresAt
                ? formatDualDate(new Date(result.user.subscriptionExpiresAt))
                : 'Active';
            const extensionMessage = wasExtended
                ? `🔄 *የVIP አባልነትዎ ተራዝሟል!* (+${durationText})\n` +
                    `📅 *አዲሱ ማብቂያ ቀን፡* *${newExpiry}*\n\n` +
                    `🎁 ከMaraki Premium ጋር ጉዞዎን ስለቀጠሉ እናመሰግናለን!`
                : `🎁 *እንኳን ደስ አሎት!* አሁን የ **${durationText}** Maraki Premium አባልነት አግኝተዋል (እስከ *${newExpiry}* የሚያገለግል)!\n` +
                    `🌟 አሁን ያለገደብ የMaraki AI የድምጽ ውይይት፣ የልምምድ ሞጁሎች እና ፈተናዎችን መጠቀም ይችላሉ።`;
            await ctx.reply(`${headerTitle}\n\n` +
                `Bank: *${result.result?.bankName || 'Dashen Bank'}*\n` +
                `Amount: *${amountPaid} ETB*\n` +
                `Reference: \`${result.result?.referenceNumber || referenceText}\`\n\n` +
                extensionMessage, { parse_mode: 'Markdown' });
        }
        else {
            const keyboard = new InlineKeyboard().text("💬 የድጋፍ ቡድኑን ያነጋግሩ (Support)", "contact_support");
            await ctx.reply(`❌ *ክፍያዎን ማረጋገጥ አልተቻለም*\n\n` +
                `ምክንያት: ${result.message || 'ክፍያውን ማረጋገጥ አልተቻለም'}.\n\n` +
                `📌 *እርዳታ ይፈልጋሉ?*\n` +
                ` ስለክፍያዎ ጥያቄ ካለዎት፣ የድጋፍ ቡድናችንን እዚሁ ቦት ላይ ለማነጋገር ከታች ያለውን **የድጋፍ ቡድኑን ያነጋግሩ (Support)** የሚለውን ይጫኑ!`, { parse_mode: 'Markdown', reply_markup: keyboard });
        }
    }
    catch (error) {
        console.error('Receipt verification error:', error);
        try {
            await notifyAdminPaymentError(ctx, referenceText, error);
        }
        catch (e) { }
        await ctx.reply(`⚠️ *የኔትዎርክ ችግር*: በአሁኑ ሰዓት ከባንክ ኔትዎርክ ጋር መገናኘት አልተቻለም። እባክዎን ከጥቂት ደቂቃዎች በኋላ እንደገና ይሞክሩ።`);
    }
}
/** Plan label for a verified amount. Thresholds must match the prices shown in handlePaymentCommand. */
export function durationLabelForAmount(amountPaid) {
    if (amountPaid >= 4999)
        return '12 MONTHS';
    if (amountPaid >= 1299)
        return '3 MONTHS';
    if (amountPaid >= 550)
        return '1 MONTH';
    if (amountPaid >= 149)
        return '1 WEEK';
    return '1 MONTH';
}
/** Human label for a tier id (weekly / monthly / quarterly / yearly). */
export function tierLabel(tier) {
    switch (tier) {
        case 'weekly': return '1 WEEK VIP';
        case 'quarterly': return '3 MONTHS VIP';
        case 'yearly': return '1 YEAR VIP';
        default: return '1 MONTH VIP';
    }
}

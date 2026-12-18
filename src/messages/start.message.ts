import { escapeHtml } from '../utils/security.util.js';

// Amharic first: new learners start at A1, so English-only instructions lose them
// before they reach the lesson. The English line keeps it readable for everyone else.
export const getStartMenuMsg = (name: string) => {
  return (
    `👋 <b>ሰላም ${escapeHtml(name)}! እንኳን ወደ Maraki AI በደህና መጡ 🌟</b>\n` +
    `<i>Welcome to Maraki AI!</i>\n\n` +
    `🎯 <b>English Speaking ይለማመዱ</b>\n` +
    `ከMaraki AI ጋር በድምጽ በማውራት እንግሊዝኛን በልበ ሙሉነት መናገር ይማሩ። ስህተት ቢሰሩ አይጨነቁ — የምንማረው በመሳሳት ነው!\n` +
    `<i>Practice speaking English naturally and confidently with your AI voice coach.</i>\n\n` +
    `👇 ለመጀመር ከታች ካሉት አማራጮች አንዱን ይጫኑ\n` +
    `<i>Tap an option below to get started</i>`
  );
};

// Aliases for backwards compatibility
export const getUnassessedStartMsg = getStartMenuMsg;
export const getAssessedStartMsg = (name: string) => getStartMenuMsg(name);
export const getPersonalizedStartMsg = getStartMenuMsg;

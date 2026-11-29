import { GoogleGenAI } from '@google/genai';
import { knowledgeManager } from './knowledge';
import { ChatMessage, UserProfile } from './types';

export class AiEngine {
  private genAI: GoogleGenAI | null = null;
  private currentApiKey: string = '';

  private getGenAI(apiKey: string): GoogleGenAI | null {
    if (!apiKey) return null;
    if (this.genAI && this.currentApiKey === apiKey) {
      return this.genAI;
    }
    try {
      this.genAI = new GoogleGenAI({ apiKey });
      this.currentApiKey = apiKey;
      return this.genAI;
    } catch (err) {
      console.error('[AI Engine] Failed to initialize GoogleGenAI:', err);
      return null;
    }
  }

  public async generateResponse(
    userMessage: string,
    senderName: string,
    senderJid: string,
    isInitialGreeting: boolean = false,
    userId: string = 'default'
  ): Promise<{ text: string; messageRelayed: boolean }> {
    const cleanId = (userId || 'default').trim() || 'default';
    const profile = knowledgeManager.getProfile(cleanId);
    const history = knowledgeManager.getChatHistory(cleanId, senderJid);

    // Record incoming user message
    knowledgeManager.addChatMessage(cleanId, senderJid, {
      role: 'user',
      content: userMessage,
      timestamp: Date.now()
    });

    // Only use Gemini if user is on Paid/Pro plan OR has provided their own Gemini API key
    const isPaid = profile.plan === 'pro';
    const hasCustomKey = !!(profile.geminiApiKey && profile.geminiApiKey.trim());
    const apiKey = (isPaid || hasCustomKey) ? (profile.geminiApiKey || process.env.GEMINI_API_KEY || '') : '';
    const aiClient = apiKey ? this.getGenAI(apiKey) : null;

    let reply = '';
    let messageRelayed = false;

    // Check if user is leaving a message to pass to owner
    const relayKeywords = [
      'tell him', 'tell her', 'tell them', 'let him know', 'let them know', 'pass this', 'pass the message',
      'inform them', 'give him this message', 'urgent', 'call me', 'can they',
      'ask them', 'meeting', 'project', 'proposal', 'hire', 'work with', 'demo'
    ];
    const isRelayIntent = relayKeywords.some(kw => userMessage.toLowerCase().includes(kw)) || userMessage.length > 25;

    if (aiClient) {
      try {
        const systemInstruction = this.buildSystemPrompt(profile, senderName, isInitialGreeting);
        
        // Format history for Gemini with alternating turns
        const recentHistory = history.slice(-8);
        const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

        for (const h of recentHistory) {
          const role = h.role === 'user' ? 'user' : 'model';
          if (contents.length > 0 && contents[contents.length - 1].role === role) {
            contents[contents.length - 1].parts[0].text += `\n${h.content}`;
          } else {
            contents.push({ role, parts: [{ text: h.content }] });
          }
        }

        if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
          contents[contents.length - 1].parts[0].text += `\n${userMessage}`;
        } else {
          contents.push({ role: 'user', parts: [{ text: userMessage }] });
        }

        const response = await aiClient.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: contents as any,
          config: {
            systemInstruction: { parts: [{ text: systemInstruction }] },
            temperature: 0.7,
            maxOutputTokens: 1000
          }
        });

        reply = response.text || '';
      } catch (err) {
        console.warn('[AI Engine] Gemini API error, falling back to smart built-in engine:', err);
        reply = this.generateSmartConversationalEngine(userMessage, profile, senderName, isInitialGreeting, history);
      }
    } else {
      // 100% Zero-Cost Smart Conversational Dialog Engine (0 API calls, ₹0 cost)
      reply = this.generateSmartConversationalEngine(userMessage, profile, senderName, isInitialGreeting, history);
    }

    // Auto-record to Relayed Messages Inbox if user communicated something meaningful
    if (isRelayIntent || (!userMessage.toLowerCase().match(/^(hi|hello|hey|yo|ok|okay|cool|thanks|thank you)$/i) && userMessage.length > 8)) {
      messageRelayed = true;
      knowledgeManager.addRelayedMessage(cleanId, {
        sender: senderJid,
        senderName: senderName || 'WhatsApp Contact',
        originalMessage: userMessage,
        summary: `Message from ${senderName || 'Contact'}: "${userMessage.slice(0, 100)}${userMessage.length > 100 ? '...' : ''}"`
      });
    }

    // Record assistant reply in history
    knowledgeManager.addChatMessage(cleanId, senderJid, {
      role: 'assistant',
      content: reply,
      timestamp: Date.now()
    });

    return { text: reply, messageRelayed };
  }

  private buildSystemPrompt(profile: UserProfile, senderName: string, isInitialGreeting: boolean): string {
    return `You are the personal AI Executive Assistant for ${profile.name}.
You are texting on WhatsApp on behalf of ${profile.name}.
Sender's name: ${senderName || 'Friend/Colleague'}.

CURRENT STATUS OF ${profile.name.toUpperCase()}:
- Status: ${profile.currentStatus.toUpperCase()} (${profile.statusMessage})
- ${profile.name} is currently away or hasn't responded in time to this chat.

BACKGROUND INFO ABOUT ${profile.name.toUpperCase()}:
- Role: ${profile.title}
- Bio: ${profile.bio}
- Current Work & Projects: ${profile.workDetails}

FAQS & KNOWLEDGE:
${profile.faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n')}

BEHAVIOR GUIDELINES:
1. TONE: Warm, natural, polite, helpful, and conversational. Speak like a real human assistant texting on WhatsApp, NOT a rigid bot or telephone IVR.
2. CONVERSATION: Directly answer whatever the contact asks. If they ask who you are or what your name is, explain that you are ${profile.name}'s AI assistant helping out while they are busy.
3. INQUIRIES & QUESTIONS: If they ask about ${profile.name}'s work, background, schedule, or availability, answer clearly and accurately using the profile information.
4. MESSAGES & REQUESTS: If they want to leave a message, schedule a meeting, or have ${profile.name} get in touch, warmly reassure them: "${profile.passMessageNote}". Ask for any relevant details (their name, contact info, or timeline) if they haven't provided them.
5. NO REPETITION: Do NOT repeat the exact same introduction on every message. Maintain natural multi-turn conversational context.
6. MOBILE-FRIENDLY: Keep messages snappy and easy to read (1-3 short paragraphs max), with occasional natural emojis.`;
  }

  private generateSmartConversationalEngine(
    userMessage: string,
    profile: UserProfile,
    senderName: string,
    isInitialGreeting: boolean,
    history: ChatMessage[]
  ): string {
    const text = userMessage.toLowerCase().trim();
    let name = senderName && senderName !== 'Web Tester' && senderName !== 'Simulator' ? senderName.split(' ')[0] : '';
    const hasHistory = history.length > 0;

    // Search chat history to remember user's name across the entire conversation
    for (const h of history) {
      if (h.role === 'user') {
        const m = h.content.match(/(?:i am|i'm|my name is|this is)\s+([a-zA-Z]{2,15})/i);
        if (m && m[1]) {
          const candidate = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
          if (!['an', 'the', 'just', 'here', 'busy', 'free', 'interested', 'looking', 'texting', 'online', 'offline'].includes(candidate.toLowerCase())) {
            name = candidate;
          }
        }
      }
    }

    // Detect user introducing their name dynamically in current turn
    const introMatch = text.match(/(?:i am|i'm|my name is|this is)\s+([a-zA-Z]{2,15})/i);
    if (introMatch && introMatch[1]) {
      const detectedName = introMatch[1].charAt(0).toUpperCase() + introMatch[1].slice(1).toLowerCase();
      if (!['an', 'the', 'just', 'here', 'busy', 'free', 'interested', 'looking', 'texting', 'online', 'offline'].includes(detectedName.toLowerCase())) {
        name = detectedName;
      }
    }
    const salutation = name ? `, ${name}` : '';

    // Multi-turn context: examine previous assistant & user turns
    const lastAssistantMsg = [...history].reverse().find(m => m.role === 'assistant')?.content.toLowerCase() || '';
    const lastUserMsg = [...history].filter(m => m.role === 'user').slice(-2, -1)[0]?.content.toLowerCase() || '';

    // 1. Thanks / Appreciation (Check first so "thanks for your help" is never misclassified as a schedule slot)
    if (text.match(/\b(thanks|thank you|thx|ty|great|perfect|awesome|appreciate|wonderful)\b/i)) {
      return `You're very welcome${salutation}! ✨ I'll make sure ${profile.name} gets the update. Have a great day ahead!`;
    }

    // 2. Goodbyes / Sign-offs
    if (text.match(/^(bye|goodbye|see ya|cya|talk later|catch you later|take care)$/i)) {
      return `Take care${salutation}! 👋 Feel free to reach out anytime. I'll make sure ${profile.name} follows up with you soon.`;
    }

    // 3. Pleasantries: "How are you?" / "How's your day?" / "How's it going?"
    if (text.match(/\b(how are you|how r u|how are u|how's it going|how is it going|how do you do|what's up|sup|hows your day|how is your day)\b/i)) {
      return `I'm doing great, thank you for asking${salutation}! 😊 Keeping everything running smoothly while ${profile.name} is away. How's your day going? What can I help you with?`;
    }

    // 4. Voice Call Request / "Can I call you?" / "Call me" / Phone talk
    if (text.match(/\b(can i call|call you|give you a call|voice call|phone call|call me|ring me|talk on phone|on phone)\b/i)) {
      return `${profile.name} is currently unable to take phone calls (${profile.statusMessage.toLowerCase()}).\n\nIf you drop the details of what you'd like to discuss right here, I'll flag it as high priority so they can call or text you back as soon as they're available!`;
    }

    // 5. If assistant previously asked about a preferred meeting slot, time, or demo:
    const isTimeOrSlot = text.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|morning|afternoon|evening|night|am|pm|\d{1,2}(:\d{2})?|\d{1,2}(st|nd|rd|th)?|weekend|next week|tonight)\b/i);
    const wasAskedSchedule = lastAssistantMsg.includes('what day') || lastAssistantMsg.includes('what time') || lastAssistantMsg.includes('time zone') || lastAssistantMsg.includes('preferred window') || lastAssistantMsg.includes('schedule') || lastAssistantMsg.includes('calendar');
    if (wasAskedSchedule && isTimeOrSlot) {
      return `Got that noted down! 📅 I've added your preferred time ("${userMessage}") to ${profile.name}'s calendar notes. They will review it and confirm with you as soon as they're back at their desk. ${profile.passMessageNote}`;
    }

    // 6. If assistant previously asked about project scope, budget, or timeline:
    const wasAskedScope = lastAssistantMsg.includes('what you\'re looking to build') || lastAssistantMsg.includes('timeline') || lastAssistantMsg.includes('budget') || lastAssistantMsg.includes('project');
    if (wasAskedScope && text.length > 5) {
      return `Thank you for sharing those details${salutation}! 💼 I've captured your project notes and placed them in ${profile.name}'s priority inbox. Would you also like to schedule a quick 15-minute call or demo to go over everything?`;
    }

    // 7. If assistant previously asked "leave a specific message?" or "anything else?"
    if (lastAssistantMsg.includes('leave a specific message') || lastAssistantMsg.includes('anything else') || lastAssistantMsg.includes('what was it you')) {
      if (text.match(/^(no|nope|nah|that's all|thats all|nothing|nothing else|im good|i'm good|all set)$/i)) {
        return `Sounds great${salutation}! 👍 I have everything logged. Have a wonderful rest of your day! ✨`;
      }
      if (text.match(/^(yes|yeah|yep|sure|ok|okay|yup)$/i)) {
        return `Go right ahead! Send over your note or question, and I'll make sure ${profile.name} sees it.`;
      }
    }

    // 8. Contact info detection (phone number or email)
    const hasPhone = text.match(/(\+?\d{1,4}?[-.\s]?\(?\d{1,3}?\)?[-.\s]?\d{1,4}[-.\s]?\d{1,4}[-.\s]?\d{1,9})/);
    const hasEmail = text.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/);
    if (hasPhone || hasEmail) {
      return `Got your contact info${salutation}! 📝 I've logged your details into ${profile.name}'s priority inbox so they can reach you directly. ${profile.passMessageNote}`;
    }

    // 6. Identity / Who are you / What's your name / Is this a bot
    if (
      text.includes('who are you') || text.includes('your name') || text.includes('ur name') ||
      text.includes('who is this') || text.includes('are you a bot') || text.includes('are you ai') ||
      text.includes('is this an ai') || text.includes('who am i speaking') || text.includes('what do you do')
    ) {
      return `Hey${salutation}! 😊 I'm ${profile.name}'s personal AI Executive Assistant.\n\n${profile.name} is currently focused on deep work / away from their phone, so I'm stepping in to answer questions, record notes, and make sure important messages don't get missed. What can I help you with today?`;
    }

    // 7. Check FAQs (Custom Knowledge Base)
    for (const faq of profile.faqs) {
      const qWords = faq.question.toLowerCase().split(/\s+/).filter(w => w.length > 3);
      const matches = qWords.filter(w => text.includes(w));
      if (matches.length >= Math.min(2, Math.max(1, qWords.length - 1))) {
        return `${faq.answer}\n\nIs there anything else you'd like to know about this${salutation}?`;
      }
    }


    // 9. Pricing / Rates / Budget / Cost inquiry
    if (text.match(/\b(price|pricing|cost|how much|rates|charge|quote|estimate|fee|fees|budget)\b/i)) {
      return `${profile.name} customizes quotes and pricing based on the scope and timeline of each project.\n\nIf you share a brief summary of what you're looking for, I'll pass it directly to ${profile.name} so they can provide you with an accurate estimate! 💼`;
    }

    // 10. Where is owner / When will he return / Availability query
    if (
      text.includes('where is') || text.includes('is he free') || text.includes('are you free') ||
      text.includes('available') || text.includes('when can') || text.includes('when will') ||
      text.includes('online') || text.includes('free to talk') || text.includes('free right now')
    ) {
      return `${profile.name} is currently away from their phone (${profile.statusMessage.toLowerCase()}).\n\nThey usually check messages and respond between focus blocks. If it's urgent, let me know what it's regarding and I'll flag it for them right away!`;
    }

    // 11. Scheduling / Meeting / Demo Booking
    if (
      text.includes('demo') || text.includes('meeting') || text.includes('meet') ||
      text.includes('schedule') || text.includes('appointment') || text.includes('book') ||
      text.includes('zoom') || text.includes('google meet') || text.includes('calendar')
    ) {
      if (isTimeOrSlot) {
        return `Got that noted down! 📅 I've added your preferred time ("${userMessage}") to ${profile.name}'s calendar notes. They will review it and confirm with you as soon as they're back at their desk. ${profile.passMessageNote}`;
      }
      return `I'd love to help set that up! 📅 What day and time (or time zone) works best for you? Let me know your preference and I'll log it for ${profile.name} to confirm.`;
    }

    // 12. What does owner do / About work / Portfolio / Projects / Services
    if (
      text.includes('what do you build') || text.includes('work') || text.includes('project') ||
      text.includes('skills') || text.includes('background') || text.includes('about') ||
      text.includes('services') || text.includes('portfolio') || text.includes('company')
    ) {
      return `${profile.name} is a ${profile.title}.\n\n💼 Current focus:\n${profile.workDetails}\n\nIf you'd like to discuss a project, proposal, or collaboration, share the details and I'll make sure they see it!`;
    }

    // 13. Urgent / Emergency
    if (text.includes('urgent') || text.includes('emergency') || text.includes('asap') || text.includes('critical')) {
      return `Understood! 🚨 I've flagged this message as HIGH PRIORITY for ${profile.name}. As soon as they check in, this will be at the very top of their list!`;
    }

    // 14. Leaving a message / "Tell him..." / "Let him know..." / "Pass this..."
    if (
      text.includes('tell him') || text.includes('tell her') || text.includes('let him know') ||
      text.includes('pass ') || text.includes('message') || text.includes('please check') ||
      text.includes('ask them') || text.includes('inform them') || text.includes('can they') ||
      text.includes('proposal') || text.includes('review')
    ) {
      return `Got it${salutation}! 👍 I've saved your message in ${profile.name}'s priority inbox:\n\n"${userMessage}"\n\n${profile.passMessageNote}`;
    }

    // 15. Initial Greeting / "Hi" / "Hello"
    if (text.match(/^(hi|hello|hey|hola|namaste|yo|good morning|morning|good afternoon|afternoon|good evening|evening)(\s+.*)?$/i)) {
      if (!hasHistory || isInitialGreeting) {
        return `Hey${salutation}! 👋\n\n${profile.name} is currently not available (${profile.statusMessage}). I'm the AI assistant.\n\nFeel free to leave a message, or let me know what you need — I can answer questions about their work or pass your note directly to them!`;
      }
      return `Hey again${salutation}! How can I help you? I can answer questions about ${profile.name}'s work or relay a message to them.`;
    }

    // 18. Contextual Intelligent Acknowledgment
    if (userMessage.length > 20) {
      return `Understood${salutation}! I've noted down: "${userMessage}" and logged it in ${profile.name}'s priority inbox. ${profile.passMessageNote}`;
    }

    return `Got it${salutation}! I've logged this for ${profile.name} and will make sure they review it as soon as they are back online. Anything else I should add?`;
  }
}

export const aiEngine = new AiEngine();

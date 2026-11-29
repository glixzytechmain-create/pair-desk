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

    const apiKey = profile.geminiApiKey || process.env.GEMINI_API_KEY || '';
    const aiClient = this.getGenAI(apiKey);

    let reply = '';
    let messageRelayed = false;

    // Check if user is leaving a message to pass to owner
    const relayKeywords = [
      'tell him', 'tell her', 'tell them', 'let him know', 'let them know', 'pass this', 'pass the message',
      'inform them', 'give him this message', 'urgent', 'call me', 'can they',
      'ask them', 'meeting', 'project', 'proposal', 'hire', 'work with'
    ];
    const isRelayIntent = relayKeywords.some(kw => userMessage.toLowerCase().includes(kw)) || userMessage.length > 30;

    if (aiClient) {
      try {
        const systemInstruction = this.buildSystemPrompt(profile, senderName, isInitialGreeting);
        
        // Format history for Gemini
        const contents = history.map(h => ({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: h.content }]
        }));
        contents.push({
          role: 'user',
          parts: [{ text: userMessage }]
        });

        const response = await aiClient.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: contents as any,
          config: {
            systemInstruction: { parts: [{ text: systemInstruction }] },
            temperature: 0.7,
            maxOutputTokens: 250
          }
        });

        reply = response.text || '';
      } catch (err) {
        console.warn('[AI Engine] Gemini API error, falling back to smart built-in engine:', err);
        reply = this.generateSmartFallback(userMessage, profile, senderName, isInitialGreeting, history);
      }
    } else {
      reply = this.generateSmartFallback(userMessage, profile, senderName, isInitialGreeting, history);
    }

    // Auto-record to Relayed Messages Inbox if user communicated something meaningful
    if (isRelayIntent || (!userMessage.toLowerCase().match(/^(hi|hello|hey|yo|ok|okay|cool|thanks|thank you)$/i) && userMessage.length > 10)) {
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
- He is currently away or hasn't responded in time to this chat.

BACKGROUND INFO ABOUT ${profile.name.toUpperCase()}:
- Role: ${profile.title}
- Bio: ${profile.bio}
- Current Work & Projects: ${profile.workDetails}

FAQS & KNOWLEDGE:
${profile.faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n')}

BEHAVIOR GUIDELINES:
1. Tone: Warm, polite, concise, professional yet conversational (friendly WhatsApp tone, 1-3 short paragraphs max).
2. ${isInitialGreeting ? `Start by politely letting them know that ${profile.name} is currently not available / away right now, and that you are his AI Assistant here to help.` : ''}
3. If they ask about ${profile.name}'s work, background, or availability, answer using the info provided above.
4. If they leave a message, request, or want him to get in touch, reassure them warmly: "${profile.passMessageNote}".
5. Never make commitments, promise deadlines, or invent facts that are not in the profile.
6. Keep messages snappy and easy to read on mobile.`;
  }

  private generateSmartFallback(
    userMessage: string,
    profile: UserProfile,
    senderName: string,
    isInitialGreeting: boolean,
    history: ChatMessage[]
  ): string {
    const text = userMessage.toLowerCase().trim();
    const name = senderName ? senderName.split(' ')[0] : 'there';
    const hasHistory = history.length > 0;

    // Check FAQs first
    for (const faq of profile.faqs) {
      const qWords = faq.question.toLowerCase().split(' ').filter(w => w.length > 3);
      const matches = qWords.filter(w => text.includes(w));
      if (matches.length >= Math.min(2, qWords.length)) {
        return faq.answer;
      }
    }

    // 1. Leaving a message / "Tell him..." / "Let him know..." / "Ask him to..."
    if (
      text.includes('tell him') || text.includes('tell her') || text.includes('let him know') ||
      text.includes('pass ') || text.includes('message') || text.includes('please check') ||
      text.includes('ask them') || text.includes('inform them') || text.includes('call me') ||
      text.includes('urgent') || text.includes('review')
    ) {
      return `Got it, ${name}! 👍 I've saved your message in ${profile.name}'s priority inbox.\n\n"${userMessage}"\n\n${profile.passMessageNote}`;
    }

    // 2. Initial Greeting / "Hi" / "Hello"
    if (text.match(/^(hi|hello|hey|hola|namaste|yo|morning|good morning|afternoon|evening)(\s+.*)?$/i)) {
      if (!hasHistory || isInitialGreeting) {
        return `Hey ${name}! 👋\n\n${profile.name} is not available at the moment (${profile.statusMessage}). I'm the AI assistant.\n\nFeel free to leave a message, or let me know what you need — I can answer questions about their work or pass your note directly to them!`;
      }
      return `Hey again! How can I help you? I can answer questions about ${profile.name}'s work or relay a message to them.`;
    }

    // 3. What does owner do / About work / Portfolio / Projects
    if (text.includes('what do') || text.includes('work') || text.includes('project') || text.includes('skills') || text.includes('background') || text.includes('about')) {
      return `${profile.name} is a ${profile.title}.\n\n💼 Current focus:\n${profile.workDetails}\n\nIf you'd like to discuss a project or collaboration, share the details and I'll make sure they see it!`;
    }

    // 4. Where is owner / Is he available / Status query
    if (text.includes('where is') || text.includes('is he free') || text.includes('are you free') || text.includes('available') || text.includes('when can') || text.includes('online')) {
      return `${profile.name} is currently away from their phone (${profile.statusMessage}).\n\nI will notify them as soon as they check in. Would you like me to leave a specific message?`;
    }

    // 5. Thanks / Appreciation
    if (text.includes('thanks') || text.includes('thank you') || text.includes('great') || text.includes('perfect')) {
      return `You're very welcome! I'll make sure ${profile.name} gets the update. Have a great day ahead! ✨`;
    }

    // 6. General / Fallback conversational response
    if (!hasHistory || isInitialGreeting) {
      return `Hi ${name}, ${profile.name} isn't available right now, so I'm stepping in as his AI assistant.\n\nI've noted down your message and will pass it directly to ${profile.name}. If there's anything specific you'd like him to know, just send it over!`;
    }

    return `Understood! I've logged this message for ${profile.name} and will make sure he reviews it as soon as he is back online. Anything else I should add?`;
  }
}

export const aiEngine = new AiEngine();

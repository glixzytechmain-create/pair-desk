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

  private sanitizeSenderName(rawName: string): string {
    if (!rawName) return '';
    const trimmed = rawName.trim();
    const blacklist = [
      'whatsapp', 'whatsapp contact', 'contact', 'user', 'unknown',
      'visitor', 'guest', 'friend', 'colleague', 'admin', 'executive',
      'web tester', 'simulator', 'someone', 'there'
    ];
    if (blacklist.includes(trimmed.toLowerCase())) return '';
    for (const b of blacklist) {
      if (trimmed.toLowerCase().startsWith(b)) return '';
    }
    // Don't use phone numbers or digits as names
    if (/^[+0-9\s-()]+$/.test(trimmed)) return '';
    const first = trimmed.split(' ')[0].replace(/[^a-zA-Z]/g, '');
    if (first.length < 2 || blacklist.includes(first.toLowerCase())) return '';
    return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  }

  public sanitizeStatusMessage(raw: string, ownerName: string = ''): string {
    if (!raw) return 'focused on deep work / away from phone';
    let s = raw.trim();
    // 1. Strip surrounding quotes, backticks, parentheses
    s = s.replace(/^["'(`]+|["')`]+$/g, '').trim();

    // 2. Cut off assistant meta instructions like ", tell me i am his assistant i may pass ur message to him"
    s = s.split(/,\s*(?:tell\s+(?:them|me|him)|say|inform|and\s+tell)/i)[0].trim();

    // 3. Strip leading meta-prompts like "tell them (that)?", "tell him (that)?", "say (that)?", "inform caller", etc.
    s = s.replace(/^(?:please\s+)?(?:tell\s+(?:them|him|her|me|caller|contacts?|everyone)|say|let\s+(?:them|him|her)\s+know|inform\s+(?:them|him|her))\s+(?:that\s+)?/i, '').trim();

    // 4. Strip leading owner name and auxiliary: "priyank is", "priyank was", "priyank", etc.
    const escapedOwner = ownerName ? ownerName.split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    if (escapedOwner) {
      s = s.replace(new RegExp(`^${escapedOwner}(?:\\s+(?:is|was))?\\s+`, 'i'), '').trim();
    }
    // Strip leading pronouns: "i am", "he is", "she is", "they are", "we are"
    s = s.replace(/^(?:i am|i'm|he is|he's|she is|she's|they are|they're|we are|we're)\s+/i, '').trim();

    // 5. Repeatedly strip leading auxiliary words: "is", "was", "currently", "now", "just", "presently"
    s = s.replace(/^(?:(?:is|was|currently|now|just|presently)\s+)+/i, '').trim();

    // 6. Normalize plain "not available" or "unavailable" to natural phrase
    if (/^(?:not available|unavailable|offline|busy|away)$/i.test(s)) {
      return 'away from their phone';
    }

    // 7. If it ends up empty or too short, return clean default
    if (!s || s.length < 3) return 'focused on deep work / away from phone';

    return s;
  }

  public async curateUserProfile(
    answers: {
      ownerName?: string;
      profession?: string;
      servicesOrInquiries?: string;
      bookingOrPricing?: string;
      availabilityOrEmergency?: string;
      customNotes?: string;
    },
    userId: string = 'default'
  ): Promise<Partial<UserProfile>> {
    const cleanId = (userId || 'default').trim() || 'default';
    const profile = knowledgeManager.getProfile(cleanId);
    const apiKey = profile.geminiApiKey || process.env.GEMINI_API_KEY || '';
    const aiClient = apiKey ? this.getGenAI(apiKey) : null;

    const name = answers.ownerName?.trim() || profile.name || 'Professional';
    const profession = answers.profession?.trim() || 'Consultant & Specialist';
    const services = answers.servicesOrInquiries?.trim() || 'High quality professional services & consultations.';
    const pricing = answers.bookingOrPricing?.trim() || 'Custom quotes and appointments based on availability.';
    const notes = answers.availabilityOrEmergency?.trim() || 'Currently focused on client work / away from phone.';

    if (aiClient) {
      try {
        const prompt = `You are an expert AI Assistant Onboarding Architect for PairDesk.
PairDesk is an autonomous WhatsApp AI assistant that protects the owner's phone when they are busy, working, in appointments, or sleeping.

A new user just completed our 30-second spot interview:
- Name / Brand: "${name}"
- Profession / Trade / Business: "${profession}"
- What people text them about (services & inquiries): "${services}"
- Pricing, booking policies, or rates: "${pricing}"
- Availability, away note, or emergency instructions: "${notes}"
${answers.customNotes ? `- Additional notes: "${answers.customNotes}"` : ''}

Your mission:
Synthesize a comprehensive, polished, highly personalized WhatsApp AI persona profile for this user.
You MUST output ONLY a valid JSON object matching this exact schema (no markdown, no backticks, just raw JSON):
{
  "name": "${name}",
  "title": "A crisp, authoritative 3-7 word job title or business headline",
  "bio": "A warm, natural 1-2 sentence professional bio describing who they are and what they excel at",
  "workDetails": "A concise, well-structured 2-4 bullet summary of their services, products, or core offerings",
  "statusMessage": "A natural explanation of why they cannot reply instantly (e.g. In client sessions / focused on projects. Responding between sessions.)",
  "passMessageNote": "A comforting, professional reassurance for contacts who leave a note or inquiry",
  "replyDelaySeconds": 10,
  "faqs": [
    {
      "question": "A realistic question a contact would text this specific person on WhatsApp?",
      "answer": "A clear, professional answer reflecting the user's services, pricing, or booking details"
    }
  ],
  "knowledgeBaseText": "# 👤 Identity & Persona\\n- Name / Brand: ${name}\\n- Role: ...\\n\\n# 💼 Core Services & Deliverables\\n...\\n\\n# 💰 Pricing & Quotation Policy\\n...\\n\\n# ⏱️ Turnaround Times & Availability\\n...\\n\\n# 📅 Consultation & Booking Workflow\\n...\\n\\n# 🚨 Urgent Inquiries & Escalation\\n...\\n\\n# ❓ Frequently Asked Questions\\n...\\n\\n# ⛔ Out-of-Scope / Boundaries\\n..."
}

CRITICAL RULES:
1. Provide between 4 and 6 rich, hyper-relevant FAQs tailored to their exact trade (${profession}).
2. Include FAQs covering: services offered, pricing/rates, booking an appointment/slot, response time, and how to reach them in urgent situations.
3. The "knowledgeBaseText" field must be a complete 8-section Markdown document consolidating all aspects of their business.
4. Keep the tone warm, capable, and natural for WhatsApp.
5. Output strictly valid JSON.`;

        const response = await aiClient.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            temperature: 0.4,
            maxOutputTokens: 2500
          }
        });

        let text = response.text || '';
        text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.title && Array.isArray(parsed.faqs)) {
          const kbDoc = parsed.knowledgeBaseText || `# 👤 Identity & Persona
- Name / Brand: ${parsed.name || name}
- Role: ${parsed.title}
- Bio: ${parsed.bio || ''}

# 💼 Core Services & Deliverables
${parsed.workDetails || services}

# 💰 Pricing & Quotation Policy
${pricing}

# ⏱️ Turnaround Times & Availability
${notes}

# 📅 Consultation & Booking Workflow
- Message your requirements or questions here on WhatsApp
- The AI logs requests into ${parsed.name || name}'s priority inbox

# 🚨 Urgent Inquiries & Escalation
- Urgent inquiries are flagged for immediate personal review

# ❓ Frequently Asked Questions
${parsed.faqs.map((f: any) => `- Q: ${f.question}\n  A: ${f.answer}`).join('\n')}

# ⛔ Out-of-Scope / Boundaries
- Direct unscheduled phone calls during focus blocks are redirected to chat notes`;

          return {
            name: parsed.name || name,
            title: parsed.title,
            bio: parsed.bio || '',
            workDetails: parsed.workDetails || services,
            statusMessage: parsed.statusMessage || notes,
            passMessageNote: parsed.passMessageNote || "I'll make sure they see your message as soon as they check in!",
            replyDelaySeconds: 10,
            knowledgeBaseText: kbDoc,
            faqs: parsed.faqs
          };
        }
      } catch (err) {
        console.warn('[AI Engine] Gemini curation error, applying smart synthesized profile:', err);
      }
    }

    // Smart algorithmic fallback if Gemini API key is not yet configured
    return {
      name,
      title: `${profession}`,
      bio: `${name} is a dedicated ${profession} providing high-impact client services and solutions.`,
      workDetails: services,
      statusMessage: notes || 'Focused on client engagements / away from phone. Checking messages between work blocks.',
      passMessageNote: `I'll make sure ${name} receives your note and follows up as soon as possible!`,
      replyDelaySeconds: 10,
      faqs: [
        {
          question: `What services does ${name} offer?`,
          answer: services
        },
        {
          question: 'What are your rates or pricing?',
          answer: pricing
        },
        {
          question: 'Can I book an appointment or call?',
          answer: `Yes! Please send your preferred day and time window, and ${name} will confirm once available.`
        },
        {
          question: 'How quickly will I get a response?',
          answer: `Messages are reviewed regularly between sessions. For urgent matters, please leave the details here and I'll flag it!`
        }
      ]
    };
  }

  private synthesizeSemanticInterviewTurn(
    ownerName: string,
    agentName: string,
    workDetails: string,
    userAnswers: string[],
    currentQCount: number,
    readyToProceed: boolean
  ): { message: string; thinking: string } {
    const w = workDetails.toLowerCase();
    const lastAns = userAnswers.length > 0 ? userAnswers[userAnswers.length - 1] : '';

    // 1. Detect Domain & Vocabulary
    let domainName = 'Professional Services';
    let q1 = `To represent your work in ${workDetails} with precision, what are the top 2 or 3 core services or projects clients most frequently reach out to hire you for?`;
    let q2 = `When prospective clients ask about these, how do you handle pricing or booking (e.g. flat package rates, monthly retainers, or custom estimates)?`;
    let q3 = `When someone reaches out while you are occupied with deep work or meetings, what reassurance and expected turnaround time should I give them?`;
    let q4 = `What is an important boundary, minimum project scope, or client requirement you want all new contacts to know upfront?`;

    if (w.match(/\b(ai|software|saas|app|code|developer|web|automation|bot|tech|platform)\b/)) {
      domainName = 'AI & Software Engineering';
      q1 = `To represent your AI & tech work accurately, what specific systems (e.g. custom AI agents, web platforms, CRM automations) do clients most frequently reach out to build?`;
      q2 = lastAns ? `Got it! For ${lastAns.slice(0, 35)}..., how do you typically quote or onboard clients—do you offer fixed milestones, retainers, or start with a discovery consultation?` : `How do you typically structure pricing and onboarding for technical projects?`;
      q3 = `When a prospective client or technical partner messages while you are coding or in flow mode, what timeline and next steps should I reassure them with?`;
      q4 = `What is the biggest technical objection or question clients usually have before deciding to work with you?`;
    } else if (w.match(/\b(dental|dentist|teeth|ortho|clinic|doctor|patient|medical|health)\b/)) {
      domainName = 'Healthcare & Clinical Practice';
      q1 = `To represent your clinic with authority, what are the primary procedures or patient concerns (e.g. routine checkups, emergency tooth pain, cosmetic treatments) patients reach out for?`;
      q2 = `When patients ask about fees or appointments, do you take insurance directly, offer flat consultation fees, or require preliminary diagnostic info first?`;
      q3 = `If a patient messages with sudden severe pain or an urgent emergency while you are in patient sessions, what exact protocol should I follow?`;
      q4 = `Are there any specific treatments or age groups that your clinic refers out or does not treat?`;
    } else if (w.match(/\b(realtor|real estate|property|properties|homes|apartments|buying|selling)\b/)) {
      domainName = 'Real Estate & Property';
      q1 = `To represent your real estate business 24/7, do you primarily focus on buyer representation, residential listings, or commercial property?`;
      q2 = `When prospective buyers or sellers message you, what qualifying details (budget, target neighborhoods, pre-approval status) should I gather before booking a showing?`;
      q3 = `When you are out hosting open houses or negotiating deals, what message should I send callers so they feel taken care of and don't contact competing agents?`;
      q4 = `Are there specific geographical areas or price tiers that are your absolute sweet spot?`;
    } else if (w.match(/\b(design|creative|brand|marketing|social media|content|video|graphics)\b/)) {
      domainName = 'Creative & Digital Agency';
      q1 = `To represent your creative work, what types of projects (e.g. brand identity, social campaigns, web design, video production) are your main specialty?`;
      q2 = `Do you offer set creative packages, or do you require a creative brief before providing custom milestone quotes?`;
      q3 = `When clients message with rush deadlines or revision requests while you are in creative flow, how should I manage their turnaround expectation?`;
      q4 = `What assets or materials must a client have ready before you can kick off a project?`;
    } else if (w.match(/\b(law|lawyer|attorney|legal|counsel)\b/)) {
      domainName = 'Legal Practice';
      q1 = `What specific areas of law (e.g. corporate contracts, immigration, litigation, estate planning) do prospective clients consult you for?`;
      q2 = `Do you charge an initial consultation fee, work on retainer, or offer preliminary case evaluations?`;
      q3 = `When someone messages with an urgent legal inquiry while you are in court or client sessions, what immediate instruction should I give them?`;
      q4 = `What jurisdiction or geographic boundaries apply to the clients you represent?`;
    }

    // 2. Synthesize Dynamic Thinking & Message for the current turn
    let thinking = '';
    let message = '';

    if (currentQCount === 0) {
      thinking = `🧠 Reasoning: Detected ${domainName} domain from intro '${workDetails.slice(0, 45)}...'. Strategy: Probe core service specializations to build an authoritative 24/7 AI persona.`;
      message = `Hey ${ownerName}! 👋 I'm ${agentName}, your AI assistant. ${q1}`;
    } else if (currentQCount === 1) {
      thinking = `🧠 Reasoning: Extracted service capabilities ('${lastAns.slice(0, 45)}...'). Strategy: Uncover commercial policies, pricing structure, and client booking workflow.`;
      message = `Got that noted down! 💼 ${q2}`;
    } else if (currentQCount === 2) {
      thinking = `🧠 Reasoning: Learned pricing and booking rules. Strategy: Identify focus block away notes, response latency guarantees, and emergency triage.`;
      message = `Understood! ${q3}`;
    } else if (currentQCount >= 3) {
      thinking = `🧠 Reasoning: 🎉 Core knowledge threshold achieved (3/3 answers). Enabling 'Save & Proceed'. Strategy: Probing edge-case policies, ideal client fit, and escalation boundaries.`;
      message = `🎉 Core Knowledge Acquired! I have enough information to represent you on WhatsApp. You can click 'Save Knowledge & Proceed' now, or tell me: ${q4}`;
    }

    return { message, thinking };
  }

  public async generateInterviewChat(
    intro: {
      ownerName?: string;
      agentName?: string;
      workDetails?: string;
    },
    chatHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    questionCount: number = 0,
    userId: string = 'default'
  ): Promise<{ message: string; thinking: string; questionCount: number; readyToProceed: boolean }> {
    const cleanId = (userId || 'default').trim() || 'default';
    const profile = knowledgeManager.getProfile(cleanId);
    const apiKey = profile.geminiApiKey || process.env.GEMINI_API_KEY || '';
    const aiClient = apiKey ? this.getGenAI(apiKey) : null;

    const ownerName = intro.ownerName?.trim() || profile.name || 'Owner';
    const agentName = intro.agentName?.trim() || 'Alex';
    const workDetails = intro.workDetails?.trim() || 'professional services';

    const userAnswers = chatHistory.filter(m => m.role === 'user').map(m => m.content);
    const currentQCount = userAnswers.length;
    const nextQCount = currentQCount + 1;
    const readyToProceed = currentQCount >= 3;

    if (aiClient) {
      try {
        const transcript = chatHistory.map(m => `${m.role === 'user' ? ownerName : agentName}: ${m.content}`).join('\n');
        const prompt = `You are ${agentName}, conducting a live onboarding interview for ${ownerName}.
Owner's Business & Intro: "${workDetails}".
Answers provided so far (${currentQCount}):
${transcript || '(Starting interview now)'}

TASK:
Synthesize Question #${currentQCount === 0 ? 1 : nextQCount}.
You MUST return strictly valid JSON matching this schema:
{
  "thinking": "1 sentence of behind-the-scenes reasoning analyzing what information was gathered and what domain knowledge gap you are probing next",
  "message": "A warm, intelligent 1-2 sentence response to ${ownerName}. ${currentQCount >= 3 ? 'Include: 🎉 Core Knowledge Acquired! You can click Save Knowledge & Proceed now, or tell me: [next question]...' : 'Ask a sharp, highly specific question probing their services, pricing, booking, or away protocols.'}"
}
Do not use markdown backticks. Return raw JSON only.`;

        const response = await aiClient.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            temperature: 0.6,
            maxOutputTokens: 350
          }
        });

        let text = response.text?.trim() || '';
        text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.message) {
          return {
            message: parsed.message,
            thinking: parsed.thinking || `🧠 Reasoning: Analyzed ${workDetails.slice(0, 30)}... Formulated dynamic question #${nextQCount}.`,
            questionCount: currentQCount === 0 ? 1 : nextQCount,
            readyToProceed
          };
        }
      } catch (err) {
        console.warn('[AI Engine] Gemini interview generation error, applying semantic knowledge discovery:', err);
      }
    }

    // Semantic Knowledge Discovery Brain (Dynamic, domain-aware, non-static)
    const { message, thinking } = this.synthesizeSemanticInterviewTurn(
      ownerName,
      agentName,
      workDetails,
      userAnswers,
      currentQCount,
      readyToProceed
    );

    return {
      message,
      thinking,
      questionCount: currentQCount === 0 ? 1 : nextQCount,
      readyToProceed
    };
  }

  public async finalizeInterviewProfile(
    intro: {
      ownerName?: string;
      agentName?: string;
      workDetails?: string;
      replyDelaySeconds?: number;
    },
    chatHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    userId: string = 'default'
  ): Promise<Partial<UserProfile>> {
    const cleanId = (userId || 'default').trim() || 'default';
    const profile = knowledgeManager.getProfile(cleanId);
    const apiKey = profile.geminiApiKey || process.env.GEMINI_API_KEY || '';
    const aiClient = apiKey ? this.getGenAI(apiKey) : null;

    const ownerName = intro.ownerName?.trim() || profile.name || 'Owner';
    const workDetails = intro.workDetails?.trim() || 'Professional Services';
    const delay = intro.replyDelaySeconds || 10;

    // Filter user answers
    const userAnswers = chatHistory.filter(m => m.role === 'user').map(m => m.content);

    if (aiClient && userAnswers.length > 0) {
      try {
        const transcript = chatHistory.map(m => `${m.role === 'user' ? 'User' : 'AI'}: ${m.content}`).join('\n');
        const prompt = `You are the Expert AI Knowledge Architect for PairDesk.
PairDesk connects 24/7 autonomous AI assistants directly to user WhatsApp accounts to protect their focus, answer inquiries, triage bookings, and log notes.

User Overview:
- Name / Brand: "${ownerName}"
- Initial Field / Trade: "${workDetails}"

Full Multi-Turn Step 4 Onboarding Interview Transcript:
${transcript}

TASK:
Go DEEP into all the answers provided during the interview. Extract every specific detail: services, turnaround times, pricing rules, booking flow, focus block away notes, client objections, and boundaries.

Synthesize a complete, highly personalized, professional profile AND a complete, unified Markdown Knowledge Base (up to 5,000 characters).
Return strictly valid JSON with this schema (no markdown formatting around the JSON, no backticks):
{
  "name": "${ownerName}",
  "title": "A crisp, authoritative 3-7 word job title or business headline",
  "bio": "A warm, natural 1-2 sentence professional bio describing who they are and what they excel at",
  "workDetails": "A concise, well-structured 2-4 bullet summary of their services, products, or core offerings",
  "statusMessage": "A natural explanation of why they cannot reply instantly based on their interview answers",
  "passMessageNote": "A comforting, professional reassurance for contacts who leave a note",
  "replyDelaySeconds": ${delay},
  "faqs": [
    {
      "question": "A realistic question a contact would text this specific person on WhatsApp?",
      "answer": "A clear, professional answer reflecting the user's services, pricing, or booking details from the interview"
    }
  ],
  "knowledgeBaseText": "# 👤 Identity & Persona\\n- Name / Brand: ...\\n\\n# 💼 Core Services & Deliverables\\n...\\n\\n# 💰 Pricing & Quotation Policy\\n...\\n\\n# ⏱️ Turnaround Times & Availability\\n...\\n\\n# 📅 Consultation & Booking Workflow\\n...\\n\\n# 🚨 Urgent Inquiries & Escalation\\n...\\n\\n# ❓ Frequently Asked Questions (Custom FAQs)\\n...\\n\\n# ⛔ Out-of-Scope / Boundaries\\n..."
}

CRITICAL: The "knowledgeBaseText" field must be a rich, concrete, deeply personalized Markdown document synthesizing all details from the interview. Do not use generic placeholders.`;

        const response = await aiClient.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            temperature: 0.4,
            maxOutputTokens: 2500
          }
        });

        let text = response.text || '';
        text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.title && Array.isArray(parsed.faqs)) {
          const kbDoc = parsed.knowledgeBaseText || `# 👤 Identity & Persona
- Name / Brand: ${parsed.name || ownerName}
- Title & Trade: ${parsed.title}
- Bio: ${parsed.bio || ''}

# 💼 Core Services & Deliverables
${parsed.workDetails || workDetails}

# 💰 Pricing & Quotation Policy
${userAnswers[1] || 'Quotes and pricing are tailored to project requirements and scope.'}

# ⏱️ Turnaround Times & Availability
${userAnswers[2] || parsed.statusMessage || 'Standard turnaround depends on project size. Available during active focus blocks.'}

# 📅 Consultation & Booking Workflow
- Message your requirements or reference styles directly on WhatsApp
- The AI logs inquiries into ${parsed.name || ownerName}'s priority inbox

# 🚨 Urgent Inquiries & Escalation
${userAnswers[3] || 'Urgent client requests are flagged for high-priority review'}

# ❓ Frequently Asked Questions (Custom FAQs)
${parsed.faqs.map((f: any) => `- Q: ${f.question}\n  A: ${f.answer}`).join('\n')}

# ⛔ Out-of-Scope / Boundaries
${userAnswers[4] || 'Unscheduled phone calls during active deep work blocks are redirected to chat notes.'}`;

          return {
            name: parsed.name || ownerName,
            title: parsed.title,
            bio: parsed.bio || '',
            workDetails: parsed.workDetails || workDetails,
            statusMessage: parsed.statusMessage || 'Focused on client work / away from phone.',
            passMessageNote: parsed.passMessageNote || "I'll make sure they see your message as soon as they check in!",
            replyDelaySeconds: delay,
            knowledgeBaseText: kbDoc,
            faqs: parsed.faqs
          };
        }
      } catch (err) {
        console.warn('[AI Engine] Interview profile synthesis error, falling back:', err);
      }
    }

    // Algorithmic synthesis fallback
    const ans0 = userAnswers[0] || workDetails;
    const ans1 = userAnswers[1] || 'Pricing and quotes are customized based on the scope, assets, and turnaround time.';
    const ans2 = userAnswers[2] || 'Currently in active focus blocks. Messages are reviewed regularly between sessions.';
    const ans3 = userAnswers[3] || 'Emergency and rush deadlines are flagged for high-priority review.';
    const ans4 = userAnswers[4] || 'All client inquiries should share requirements or reference details right here.';

    const fallbackDoc = `# 👤 Identity & Persona
- Name / Brand: ${ownerName}
- Title & Trade: ${workDetails.slice(0, 60)}
- Persona & Tone: Professional, warm, responsive, and direct

# 💼 Core Services & Deliverables
${ans0}

# 💰 Pricing & Quotation Policy
${ans1}

# ⏱️ Turnaround Times & Availability
${ans2}

# 📅 Consultation & Booking Workflow
- Message your requirements or reference styles directly on WhatsApp
- The AI logs inquiries into ${ownerName}'s priority inbox for personal confirmation

# 🚨 Urgent Inquiries & Escalation
${ans3}

# ❓ Frequently Asked Questions (Custom FAQs)
- Q: What services do you provide?
  A: ${ans0.slice(0, 150)}
- Q: What are your rates or pricing?
  A: ${ans1.slice(0, 150)}
- Q: What is your typical turnaround time?
  A: ${ans2.slice(0, 150)}

# ⛔ Out-of-Scope / Boundaries
${ans4}`;

    return {
      name: ownerName,
      title: `${workDetails.slice(0, 50)}`,
      bio: `${ownerName} provides dedicated ${workDetails}.`,
      workDetails: ans0,
      statusMessage: ans2,
      passMessageNote: `I'll make sure ${ownerName} receives your note and follows up as soon as possible!`,
      replyDelaySeconds: delay,
      knowledgeBaseText: fallbackDoc,
      faqs: [
        {
          question: `What services does ${ownerName} provide?`,
          answer: ans0
        },
        {
          question: 'What are your rates or pricing?',
          answer: ans1
        },
        {
          question: 'Can I schedule a call or appointment?',
          answer: `Yes! Please send your preferred day and time, and ${ownerName} will confirm availability.`
        },
        {
          question: 'What is your turnaround time?',
          answer: ans2
        }
      ]
    };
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
    const cleanSender = this.sanitizeSenderName(senderName);

    // Record incoming user message
    knowledgeManager.addChatMessage(cleanId, senderJid, {
      role: 'user',
      content: userMessage,
      timestamp: Date.now()
    });

    // Pro mode toggle: Pro uses Gemini API key for that specific user. Free uses our Zero-Cost Neural Model.
    const isPro = profile.plan === 'pro';
    const hasCustomKey = !!(profile.geminiApiKey && profile.geminiApiKey.trim());
    const apiKey = (isPro || hasCustomKey) ? (profile.geminiApiKey || process.env.GEMINI_API_KEY || '') : '';
    const aiClient = apiKey ? this.getGenAI(apiKey) : null;

    let reply = '';
    let messageRelayed = false;

    // Check if user is explicitly leaving a message to pass to owner
    const relayKeywords = [
      'tell him', 'tell her', 'tell them', 'let him know', 'let them know', 'pass this', 'pass the message',
      'inform them', 'give him this message', 'urgent', 'call me', 'can they',
      'ask them', 'proposal', 'hire', 'work with'
    ];
    const isRelayIntent = relayKeywords.some(kw => userMessage.toLowerCase().includes(kw));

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
          model: 'gemini-2.5-flash',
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

    // Only auto-record to Relayed Messages Inbox if user genuinely intended to pass a message,
    // provided contact details (phone/email), or asked for urgent callback/booking
    const hasContactDetails = !!(userMessage.match(/(\+?\d{1,4}?[-.\s]?\(?\d{1,3}?\)?[-.\s]?\d{1,4}[-.\s]?\d{1,4}[-.\s]?\d{1,9})/) || userMessage.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/));
    const isMeetingBooking = !!(userMessage.toLowerCase().match(/\b(schedule|meeting|appointment|demo|call me|book)\b/i) && userMessage.length > 15);
    
    if (isRelayIntent || hasContactDetails || isMeetingBooking) {
      messageRelayed = true;
      knowledgeManager.addRelayedMessage(cleanId, {
        sender: senderJid,
        senderName: cleanSender || 'WhatsApp Contact',
        originalMessage: userMessage,
        summary: `Note from ${cleanSender || 'Contact'}: "${userMessage.slice(0, 100)}${userMessage.length > 100 ? '...' : ''}"`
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
    const cleanSender = this.sanitizeSenderName(senderName);
    const senderDescription = cleanSender ? `Sender's name: ${cleanSender}` : `Sender's personal name: Unknown (do NOT address them as 'WhatsApp', 'User', or 'Friend')`;
    const cleanStatus = this.sanitizeStatusMessage(profile.statusMessage, profile.name);

    const kbSection = profile.knowledgeBaseText ? `
==================================================
AUTHORITATIVE DEEP KNOWLEDGE BASE (5,000 CHAR MAX):
==================================================
${profile.knowledgeBaseText}
==================================================
` : `
BACKGROUND INFO ABOUT ${profile.name.toUpperCase()}:
- Role: ${profile.title}
- Bio: ${profile.bio}
- Current Work & Projects: ${profile.workDetails}

FAQS & KNOWLEDGE:
${profile.faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n')}
`;

    return `You are the personal AI Assistant for ${profile.name}.
You are texting on WhatsApp on behalf of ${profile.name}.
${senderDescription}.

CURRENT STATUS OF ${profile.name.toUpperCase()}:
- Status: ${profile.currentStatus.toUpperCase()} (${cleanStatus})
- ${profile.name} is currently away or hasn't responded in time to this chat.

${kbSection}

BEHAVIOR GUIDELINES:
1. TONE: Warm, natural, polite, helpful, and conversational. Speak like a real human assistant texting on WhatsApp, NOT a rigid bot or telephone IVR.
2. CONVERSATION: Directly answer whatever the contact asks using the authoritative Knowledge Base.
3. INQUIRIES & QUESTIONS: If they ask about services, pricing, turnaround times, booking, or policies, answer accurately and conversationally using the knowledge base.
4. MESSAGES & REQUESTS: If they want to leave a message, schedule a meeting, or have ${profile.name} get in touch, warmly reassure them: "${profile.passMessageNote}". Ask for any relevant details (their name, contact info, or timeline) if they haven't provided them.
5. NO REPETITION: Do NOT repeat the exact same introduction on every message. Maintain natural multi-turn conversational context.
6. MOBILE-FRIENDLY: Keep messages snappy and easy to read (1-3 short paragraphs max), with occasional natural emojis.
7. NAME ADDRESSING: If the sender's real name is known (${cleanSender || 'none'}), you may greet them warmly by their first name. If their name is unknown, NEVER address them as "WhatsApp", "User", "Client", or other placeholders. Simply speak naturally without a name salutation.
8. PASSING MESSAGES: Only tell the contact "I've logged this for ${profile.name}" if they explicitly ask to leave a note or share their contact info/inquiry. For general chat, greetings, or questions, answer directly without claiming to relay a note.`;
  }

  private generateSmartConversationalEngine(
    userMessage: string,
    profile: UserProfile,
    senderName: string,
    isInitialGreeting: boolean,
    history: ChatMessage[]
  ): string {
    const text = userMessage.toLowerCase().trim();
    let name = this.sanitizeSenderName(senderName);
    const hasHistory = history.length > 0;

    // Search chat history to remember user's name across the entire conversation
    for (const h of history) {
      if (h.role === 'user') {
        const m = h.content.match(/(?:i am|i'm|my name is|this is)\s+([a-zA-Z]{2,15})/i);
        if (m && m[1]) {
          const candidate = this.sanitizeSenderName(m[1]);
          if (candidate && !['an', 'the', 'just', 'here', 'busy', 'free', 'interested', 'looking', 'texting', 'online', 'offline'].includes(candidate.toLowerCase())) {
            name = candidate;
          }
        }
      }
    }

    // Detect user introducing their name dynamically in current turn
    const introMatch = text.match(/(?:i am|i'm|my name is|this is)\s+([a-zA-Z]{2,15})/i);
    if (introMatch && introMatch[1]) {
      const candidate = this.sanitizeSenderName(introMatch[1]);
      if (candidate && !['an', 'the', 'just', 'here', 'busy', 'free', 'interested', 'looking', 'texting', 'online', 'offline'].includes(candidate.toLowerCase())) {
        name = candidate;
      }
    }
    const salutation = name ? `, ${name}` : '';

    // Multi-turn context: examine previous assistant & user turns
    const lastAssistantMsg = [...history].reverse().find(m => m.role === 'assistant')?.content.toLowerCase() || '';

    // 0. Automated bot greetings suppression (e.g. PW Store repeatedly sending "Welcome!")
    if (text.match(/^(welcome|welcome!|welcome to [a-z0-9 ]+)$/i)) {
      return '';
    }

    // 1. Thanks / Appreciation
    if (text.match(/\b(thanks|thank you|thx|ty|great|perfect|awesome|appreciate|wonderful)\b/i)) {
      return `You're very welcome${salutation}! ✨ I'll make sure ${profile.name} gets the update. Have a great day ahead!`;
    }

    // 2. Goodbyes / Sign-offs
    if (text.match(/^(bye|goodbye|see ya|cya|talk later|catch you later|take care)$/i)) {
      return `Take care${salutation}! 👋 Feel free to reach out anytime. I'll make sure ${profile.name} follows up with you soon.`;
    }

    // 3. Short Acknowledgments ("ok", "cool", "noted", "sure")
    if (text.match(/^(ok|okay|k|cool|sure|noted|alright|got it|nice|fine|np|no problem|sounds good)$/i)) {
      return `Sounds good${salutation}! 👍 Let me know if you need anything else.`;
    }

    const cleanStatus = this.sanitizeStatusMessage(profile.statusMessage, profile.name);
    const ownerFirst = profile.name.split(' ')[0] || 'they';
    const escapedOwner = profile.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 4a. Inquiries specifically about the owner: "How is his day?", "How is he doing?", "How's Priyank doing?"
    if (text.match(new RegExp(`\\b(how is (?:his|her|their|${escapedOwner}'?s?) day|hows (?:his|her|their|${escapedOwner}'?s?) day|how is (?:he|she|${escapedOwner}) doing|how's (?:he|she|${escapedOwner}) doing|is (?:he|she|${escapedOwner}) doing well|how are things with (?:him|her|${escapedOwner}))\\b`, 'i'))) {
      return `${ownerFirst}'s day is going great, thank you for asking${salutation}! 😊 ${ownerFirst} is currently ${cleanStatus}, which is why I'm stepping in to manage chats. Did you want me to pass along a quick note or question to ${ownerFirst}?`;
    }

    // 4b. Pleasantries to the assistant: "How are you?" / "How's your day?" / "How's it going?"
    if (text.match(/\b(how are you|how r u|how are u|how's it going|how is it going|how do you do|what's up|sup|hows your day|how is your day)\b/i)) {
      return `I'm doing great, thank you for asking${salutation}! 😊 Keeping everything running smoothly while ${profile.name} is ${cleanStatus}. How's your day going? What can I help you with?`;
    }

    // 5. Voice Call Request / "Can I call you?" / "Call me" / Phone talk
    if (text.match(/\b(can i call|call you|give you a call|voice call|phone call|call me|ring me|talk on phone|on phone)\b/i)) {
      return `${profile.name} is currently unable to take phone calls (${cleanStatus}).\n\nIf you drop the details of what you'd like to discuss right here, I'll flag it as high priority so they can call or text you back as soon as they're available!`;
    }

    // 6. If assistant previously asked about a preferred meeting slot, time, or demo:
    const isTimeOrSlot = text.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|morning|afternoon|evening|night|am|pm|\d{1,2}(:\d{2})?|\d{1,2}(st|nd|rd|th)?|weekend|next week|tonight)\b/i);
    const wasAskedSchedule = lastAssistantMsg.includes('what day') || lastAssistantMsg.includes('what time') || lastAssistantMsg.includes('time zone') || lastAssistantMsg.includes('preferred window') || lastAssistantMsg.includes('schedule') || lastAssistantMsg.includes('calendar');
    if (wasAskedSchedule && isTimeOrSlot) {
      return `Got that noted down! 📅 I've added your preferred time ("${userMessage}") to ${profile.name}'s calendar notes. They will review it and confirm with you as soon as they're back at their desk. ${profile.passMessageNote}`;
    }

    // 7. If assistant previously asked about project scope, budget, or timeline:
    const wasAskedScope = lastAssistantMsg.includes('what you\'re looking to build') || lastAssistantMsg.includes('timeline') || lastAssistantMsg.includes('budget') || lastAssistantMsg.includes('project');
    if (wasAskedScope && text.length > 5) {
      return `Thank you for sharing those details${salutation}! 💼 I've captured your project notes and placed them in ${profile.name}'s priority inbox. Would you also like to schedule a quick 15-minute call or demo to go over everything?`;
    }

    // 8. If assistant previously asked "leave a specific message?" or "anything else?"
    if (lastAssistantMsg.includes('leave a specific message') || lastAssistantMsg.includes('anything else') || lastAssistantMsg.includes('what was it you')) {
      if (text.match(/^(no|nope|nah|that's all|thats all|nothing|nothing else|im good|i'm good|all set)$/i)) {
        return `Sounds great${salutation}! 👍 I have everything logged. Have a wonderful rest of your day! ✨`;
      }
      if (text.match(/^(yes|yeah|yep|sure|ok|okay|yup)$/i)) {
        return `Go right ahead! Send over your note or question, and I'll make sure ${profile.name} sees it.`;
      }
    }

    // 9. Contact info detection (phone number or email)
    const hasPhone = text.match(/(\+?\d{1,4}?[-.\s]?\(?\d{1,3}?\)?[-.\s]?\d{1,4}[-.\s]?\d{1,4}[-.\s]?\d{1,9})/);
    const hasEmail = text.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/);
    if (hasPhone || hasEmail) {
      return `Got your contact info${salutation}! 📝 I've logged your details into ${profile.name}'s priority inbox so they can reach you directly. ${profile.passMessageNote}`;
    }

    // 10. Identity / Who are you / What's your name / Is this a bot
    if (
      text.includes('who are you') || text.includes('your name') || text.includes('ur name') ||
      text.includes('who is this') || text.includes('are you a bot') || text.includes('are you ai') ||
      text.includes('is this an ai') || text.includes('who am i speaking') || text.includes('what do you do')
    ) {
      return `Hey${salutation}! 😊 I'm ${profile.name}'s personal AI Assistant.\n\n${profile.name} is currently ${cleanStatus}, so I'm stepping in to answer questions, record notes, and make sure important messages don't get missed. What can I help you with today?`;
    }

    // 11. Check FAQs (Custom Knowledge Base)
    const faqStopWords = new Set(['what', 'when', 'where', 'which', 'will', 'they', 'your', 'have', 'from', 'about', 'does', 'with', 'this', 'that', 'there', 'please', 'tell']);
    for (const faq of profile.faqs) {
      const cleanFaqQ = faq.question.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
      const qWords = cleanFaqQ.split(/\s+/).filter(w => w.length > 2 && !faqStopWords.has(w));
      if (qWords.length === 0) continue;
      const matches = qWords.filter(w => text.includes(w));
      if (matches.length >= Math.min(2, qWords.length)) {
        const leadIns = [
          `Happy to clarify${salutation}!`,
          `Great question${salutation}!`,
          `Here is what you need to know${salutation}:`
        ];
        const followUps = [
          `Does that answer your question, or would you like more details?`,
          `Feel free to let me know if you need any further details on this!`,
          `Would you like me to leave a note for ${profile.name} regarding this as well?`
        ];
        const lead = leadIns[Math.floor(Math.random() * leadIns.length)];
        const follow = followUps[Math.floor(Math.random() * followUps.length)];
        return `${lead} ${faq.answer}\n\n${follow}`;
      }
    }

    // 11b. Turnaround time / Delivery speed / Timeline inquiry
    if (text.match(/\b(turnaround|how long|how fast|time to complete|delivery time|delivery speed|timeline|when can you finish|lead time|how much time)\b/i)) {
      if (profile.knowledgeBaseText && profile.knowledgeBaseText.toLowerCase().includes('turnaround')) {
        const lines = profile.knowledgeBaseText.split('\n');
        const tIdx = lines.findIndex(l => l.toLowerCase().includes('turnaround'));
        if (tIdx !== -1) {
          const tSection = lines.slice(tIdx + 1, tIdx + 4).join('\n').replace(/^[#-]\s*/gm, '').trim();
          if (tSection) {
            return `Great question${salutation}! For turnaround times:\n\n${tSection}\n\nDo you have a specific target deadline or launch date in mind?`;
          }
        }
      }
      return `Typical turnaround depends on the scope of the project, but ${profile.name} aims to deliver work as quickly as possible without sacrificing quality.\n\nCould you share what timeline or deadline you have in mind? I'll make sure ${profile.name} reviews it!`;
    }

    // 12. Pricing / Rates / Budget / Cost inquiry
    if (text.match(/\b(price|pricing|cost|how much|rates|charge|quote|estimate|fee|fees|budget)\b/i)) {
      if (profile.knowledgeBaseText) {
        const pricingMatch = profile.knowledgeBaseText.match(/(?:^|\n)#+\s*(?:[^\n]*Pricing[^\n]*)\n([\s\S]*?)(?=\n#+|$)/i);
        if (pricingMatch && pricingMatch[1].trim()) {
          return `Here is ${profile.name}'s pricing and quotation policy:\n\n${pricingMatch[1].trim()}\n\nCould you share what you're looking for or your expected timeline? I'll pass it straight to ${profile.name} to confirm details! 💼`;
        }
      }
      const pricingStarters = [
        `Thanks for asking about pricing${salutation}!`,
        `Glad you reached out regarding pricing${salutation}!`,
        `Great question on project rates${salutation}!`
      ];
      const starter = pricingStarters[Math.floor(Math.random() * pricingStarters.length)];
      return `${starter} ${profile.name} tailors pricing and project estimates directly to your specific scope and timeline requirements.\n\nCould you share a quick sentence or two about what you're looking for or your expected timeline? I'll pass it straight to ${profile.name} so they can get back to you with an exact estimate! 💼`;
    }

    // 13. Where is owner / When will he return / Availability query
    if (
      text.includes('where is') || text.includes('is he free') || text.includes('are you free') ||
      text.includes('available') || text.includes('when can') || text.includes('when will') ||
      text.includes('online') || text.includes('free to talk') || text.includes('free right now')
    ) {
      return `${profile.name} is currently ${cleanStatus}.\n\nThey regularly check incoming messages between focus blocks. If your matter is time-sensitive, just tell me what it's regarding and I'll make sure it's at the top of their list! ⏱️`;
    }

    // 14. Scheduling / Meeting / Demo Booking
    if (
      text.includes('demo') || text.includes('meeting') || text.includes('meet') ||
      text.includes('schedule') || text.includes('appointment') || text.includes('book') ||
      text.includes('zoom') || text.includes('google meet') || text.includes('calendar')
    ) {
      if (isTimeOrSlot) {
        return `Got that noted down! 📅 I've added your preferred window ("${userMessage}") to ${profile.name}'s calendar notes. They will review it and confirm with you as soon as they're back at their desk. ${profile.passMessageNote}`;
      }
      return `I'd be glad to help arrange that! 📅 What day and general time window works best for your schedule? Let me know your preference and I'll log it for ${profile.name} to confirm.`;
    }

    // 15. What does owner do / About work / Business / Portfolio / Projects / Services
    if (
      text.includes('business') || text.includes('company') || text.includes('what do you build') ||
      text.includes('what does he do') || text.includes('what do you do') || text.includes('work') ||
      text.includes('project') || text.includes('skills') || text.includes('background') ||
      text.includes('about') || text.includes('services') || text.includes('portfolio') ||
      text.includes('agency') || text.includes('firm') || text.includes('trade')
    ) {
      return `Glad you asked${salutation}! ${profile.name} is a ${profile.title}.\n\n💼 Core Focus & Expertise:\n${profile.workDetails}\n\nWere you looking to explore a specific project or collaborate together? Feel free to tell me what you have in mind!`;
    }

    // 16. Urgent / Emergency
    if (text.includes('urgent') || text.includes('emergency') || text.includes('asap') || text.includes('critical')) {
      return `Understood! 🚨 I've flagged this message as HIGH PRIORITY for ${profile.name}. As soon as they check in, this will be at the very top of their list!`;
    }

    // 16b. Confusion: "Huh ?", "What ?", "Wat", "Pardon ?", "Excuse me ?"
    if (text.match(/^(huh|huh\s*\?+|what\s*\?+|wat\s*\?+|wait\s+what|sorry\s*\?+|pardon\s*\?+|excuse me\s*\?+|i don't get it|idk)\b/i)) {
      return `Haha no worries${salutation}! Just to clarify: I'm ${profile.name}'s personal AI assistant helping manage their WhatsApp chats while they are ${cleanStatus}. You can ask about their work or leave a note, and I'll pass it right along! 👍`;
    }

    // 17. Explicit Relay: Leaving a message / "Tell him..." / "Let him know..." / "Pass this..."
    if (
      text.includes('tell him') || text.includes('tell her') || text.includes('let him know') ||
      text.includes('pass ') || text.includes('message') || text.includes('please check') ||
      text.includes('ask them') || text.includes('inform them') || text.includes('can they') ||
      text.includes('proposal') || text.includes('review')
    ) {
      return `Got it${salutation}! 👍 I've saved your message in ${profile.name}'s priority inbox:\n\n"${userMessage}"\n\n${profile.passMessageNote}`;
    }

    // 18. Initial Greeting / "Hi" / "Hello"
    if (text.match(/^(hi|hello|hey|hola|namaste|yo|good morning|morning|good afternoon|afternoon|good evening|evening)(\s+.*)?$/i)) {
      if (!hasHistory || isInitialGreeting) {
        const greetings = [
          `Hey${salutation}! 👋\n\n${profile.name} is currently ${cleanStatus}, so I'm stepping in as their personal AI assistant.\n\nFeel free to ask about their services or leave a note, and I'll make sure they receive it directly!`,
          `Hello${salutation}! 😊\n\nI'm ${profile.name}'s AI assistant. ${profile.name} is currently ${cleanStatus}.\n\nWhat can I help you with today? I can answer questions about their work or relay a message right away.`,
          `Hi${salutation}! Great to hear from you. 🌟\n\n${profile.name} is tied up with ${cleanStatus} at the moment. How can I help you, or would you like to leave a note for when they check in?`
        ];
        return greetings[Math.floor(Math.random() * greetings.length)];
      }
      return `Hey again${salutation}! How can I help you? I can answer questions about ${profile.name}'s work or relay a message to them.`;
    }

    // 19. If user sent a detailed description (>45 chars) that wasn't categorized above:
    if (userMessage.length > 45) {
      return `Thank you for sharing those details${salutation}! I've noted this down for ${profile.name}. ${profile.passMessageNote}`;
    }

    // 20. Smart Rotating Conversational Fallbacks (Guaranteed ZERO consecutive repetition)
    const fallbacks = [
      `Thanks for reaching out${salutation}! I'm keeping an eye on messages for ${profile.name} while they're away. If you have a question or would like to leave a note for them, feel free to drop it right here!`,
      `Got your message${salutation}! ${profile.name} is currently tied up, but I'm here to help. Is there a specific note or inquiry you'd like me to pass along?`,
      `Noted${salutation}! Let me know what you need or what you'd like to ask ${profile.name}, and I'll make sure they get the update as soon as they check in.`,
      `Understood${salutation}! Feel free to share any details, and I'll make sure ${profile.name} sees them directly.`
    ];

    const freshFallbacks = fallbacks.filter(f => !lastAssistantMsg.includes(f.slice(0, 25).toLowerCase()));
    const pool = freshFallbacks.length > 0 ? freshFallbacks : fallbacks;
    return pool[Math.floor(Math.random() * pool.length)];
  }
}

export const aiEngine = new AiEngine();


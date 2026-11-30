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

  public detectLanguageAndTone(text: string): { lang: 'hinglish' | 'english'; isRespectful: boolean } {
    const t = (text || '').toLowerCase();
    const hinglishRegex = /\b(mai|main|mera|meri|mere|hu|hoon|hai|hain|karta|karte|karti|kar|kaam|se|baaki|chhota|chhoti|chhote|mota|mote|paisa|paise|rupaye|kharcha|kharche|deta|dete|deti|bhi|v|toh|to|nahi|nahin|aata|jaata|aapse|aap|aapka|aapke|aapki|bhai|bhaiya|ji|namaste|ram\s*ram|theek|kripya|sab|sabse|kya|kyun|kaise|kahan|kab|kitna|kitne|ghar|dukaan|dost|leke|lete|bata|batao|karo|bhej|dekh|lena|dena|accha|achha)\b/i;
    const devanagariRegex = /[\u0900-\u097F]/;
    const isHinglish = hinglishRegex.test(t) || devanagariRegex.test(text);
    const isRespectful = /\b(aap|aapka|aapke|aapki|ji|namaste|kripya|sir|madam)\b/i.test(t);
    return { lang: isHinglish ? 'hinglish' : 'english', isRespectful };
  }

  public extractLocation(text: string): string {
    const t = text || '';
    // Hinglish: "<City> se"
    const hinglishMatch = t.match(/\b([A-Za-z]+)\s+se\b/i);
    if (hinglishMatch && hinglishMatch[1]) {
      const loc = hinglishMatch[1].trim();
      const blacklist = ['mai', 'aapse', 'kisi', 'sab', 'ghar', 'door', 'aise', 'waha', 'kaam', 'start', 'end', 'free'];
      if (!blacklist.includes(loc.toLowerCase()) && loc.length > 2) {
        return loc.charAt(0).toUpperCase() + loc.slice(1).toLowerCase();
      }
    }
    // English: "from <City>", "in <City>", "based in <City>"
    const engMatch = t.match(/\b(?:from|in|at|based in)\s+([A-Za-z]+)\b/i);
    if (engMatch && engMatch[1]) {
      const loc = engMatch[1].trim();
      const blacklist = ['home', 'office', 'scratch', 'day', 'work', 'clients', 'here', 'the', 'our', 'my', 'your', 'any', 'all', 'deep', 'general', 'private'];
      if (!blacklist.includes(loc.toLowerCase()) && loc.length > 2) {
        return loc.charAt(0).toUpperCase() + loc.slice(1).toLowerCase();
      }
    }
    return '';
  }

  public extractTitleAndDomain(ownerName: string, intro: string): { title: string; trade: string; location: string; cleanOwner: string } {
    const combined = `${ownerName || ''} ${intro || ''}`.toLowerCase();
    const location = this.extractLocation(intro || '');
    let trade = 'services';
    let title = 'Independent Specialist';

    if (combined.match(/\b(plumb|plumber|plumbing|nal|pipe|leak|fitting)\b/)) {
      trade = 'plumbing aur maintenance';
      title = 'Plumber & Household Maintenance Specialist';
    } else if (combined.match(/\b(electric|electrician|bijli|wiring|motor)\b/)) {
      trade = 'electrical repairs';
      title = 'Electrician & Electrical Technician';
    } else if (combined.match(/\b(carpent|carpenter|furniture|badhai|wood)\b/)) {
      trade = 'carpentry';
      title = 'Carpenter & Furniture Craftsman';
    } else if (combined.match(/\b(paint|painter|whitewash|color)\b/)) {
      trade = 'painting';
      title = 'Professional Painter & Decorator';
    } else if (combined.match(/\b(clean|cleaning|maid|sweeper|housekeep)\b/)) {
      trade = 'home cleaning';
      title = 'Home Cleaning Specialist';
    } else if (combined.match(/\b(mechanic|garage|car repair|bike repair|auto)\b/)) {
      trade = 'vehicle repair & mechanics';
      title = 'Automotive & Mechanical Technician';
    } else if (combined.match(/\b(design|designer|graphic|logo|branding|ui|ux|thumbnail)\b/)) {
      trade = 'graphic design';
      title = 'Graphic Designer & Branding Specialist';
    } else if (combined.match(/\b(code|developer|software|web|full stack|frontend|backend|app)\b/)) {
      trade = 'software development';
      title = 'Software Developer & Tech Specialist';
    } else if (combined.match(/\b(dental|dentist|teeth|clinic|doctor|patient|medical)\b/)) {
      trade = 'dental clinic';
      title = 'Dental Clinic Specialist';
    } else if (combined.match(/\b(food|restaurant|cafe|culinary|chef|bhatt|snack|cooking)\b/)) {
      trade = 'culinary & food brand';
      title = 'Food Brand & Culinary Specialist';
    } else if (combined.match(/\b(realtor|real estate|property|broker|flats)\b/)) {
      trade = 'real estate & property advisory';
      title = 'Real Estate Advisor';
    } else if (combined.match(/\b(teach|tutor|coaching|class|study|math|science)\b/)) {
      trade = 'academic tutoring & education';
      title = 'Academic Tutor & Educator';
    } else if (combined.match(/\b(salon|parlour|makeup|hair|beauty|barber)\b/)) {
      trade = 'grooming & styling';
      title = 'Hair & Beauty Specialist';
    } else if (combined.match(/\b(tailor|stitching|kapde|cloth|boutique)\b/)) {
      trade = 'custom tailoring & fashion';
      title = 'Tailor & Custom Apparel Specialist';
    } else if (combined.match(/\b(driver|cab|taxi|chauffeur|transport)\b/)) {
      trade = 'driving & transportation';
      title = 'Professional Driver & Chauffeur';
    }

    if (location) {
      title = `${title} (${location})`;
    }

    const cleanOwner = (ownerName || 'Owner')
      .replace(/\b(plumber|electrician|carpenter|designer|developer|doctor|driver|tailor)\b/gi, '')
      .trim() || ownerName || 'Owner';

    return { title, trade, location, cleanOwner };
  }

  private synthesizeSemanticInterviewTurn(
    ownerName: string,
    agentName: string,
    workDetails: string,
    userAnswers: string[],
    currentQCount: number,
    readyToProceed: boolean
  ): { message: string; thinking: string } {
    const { lang } = this.detectLanguageAndTone(`${workDetails} ${userAnswers.join(' ')}`);
    const { title, trade, location, cleanOwner } = this.extractTitleAndDomain(ownerName, workDetails);
    const isHinglish = lang === 'hinglish';
    const lastAns = userAnswers.length > 0 ? userAnswers[userAnswers.length - 1].trim() : '';

    let message = '';
    let thinking = '';

    if (currentQCount === 0) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Hinglish intro detect kiya. Location: ${location || 'Service Area'}, Kaam: ${trade}. Core services aur primary request types probe kar rahe hain.`;
        message = `Namaste ${cleanOwner} ji! 🙏 Main ${agentName} hu, aapka AI assistant. ${location ? `${location} me ` : ''}aapke ${trade} ke baare me jaan ke achha laga. Aam taur pe log sabse zyada kin-kin kaamo ya problems ke liye aapse contact karte hain?`;
      } else {
        thinking = `🧠 Reasoning: Detected English intro. Location: ${location || 'Service Area'}, Field: ${trade}. Probing core service requests.`;
        message = `Hey ${cleanOwner}! 👋 I'm ${agentName}, your AI assistant. Great to connect! In your work with ${trade}${location ? ` in ${location}` : ''}, what specific jobs or requests do clients message you for most frequently?`;
      }
    } else if (currentQCount === 1) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Core services extracted ('${lastAns.slice(0, 35)}...'). Secondary capabilities aur scope expand kar rahe hain.`;
        message = `Badiya! '${lastAns.slice(0, 40)}' noted. Iske alawa, kya aap koi secondary ya related household kaam bhi karte hain jo clients aapse karwa sakte hain?`;
      } else {
        thinking = `🧠 Reasoning: Learned core services ('${lastAns.slice(0, 35)}...'). Probing secondary offerings and project scope.`;
        message = `Got that down! Beyond '${lastAns.slice(0, 35)}', do you offer any secondary services or related tasks that clients should know about?`;
      }
    } else if (currentQCount === 2) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Services scope clear. Ab pricing model, free goodwill tasks aur estimation policy verify kar rahe hain.`;
        message = `Samajh gaya! Pricing ke baare me thoda bataye—kaam ka kharcha aap kaise calculate karte hain (jaise chhote-mote kaam, ghante ke hisab se, ya visit karke estimate dena)?`;
      } else {
        thinking = `🧠 Reasoning: Service scope mapped. Uncovering pricing structure, free inspections/tasks, and quotation flow.`;
        message = `Understood! How do you handle pricing and quotes (e.g. fixed rates, hourly, or visiting to estimate based on time and materials)? Do you offer any minor checks for free?`;
      }
    } else if (currentQCount === 3) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Pricing rules recorded. [Core threshold unlocked]. Ab service coverage area aur travel distance limitations probe kar rahe hain.`;
        message = `Bilkul theek. ${location ? `${location} me ` : ''}Aap kin-kin ilaqo (areas) me service dete hain? Kya shahar se thoda door jane pe extra travel charge lagta hai?`;
      } else {
        thinking = `🧠 Reasoning: Pricing captured. [Core threshold unlocked]. Exploring geographic service area and travel limits.`;
        message = `Clear! What areas or neighborhoods do you cover? Do you charge extra for travel or site visits outside your primary zone?`;
      }
    } else if (currentQCount === 4) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Service areas defined. Daily working hours, weekend availability aur timing schedule capture kar rahe hain.`;
        message = `Noted! Kaam karne ka daily time kya rehta hai aapka—subah kitne baje se shaam ko kitne baje tak? Aur kya Sunday ya chhutti ke din bhi available rehte hain?`;
      } else {
        thinking = `🧠 Reasoning: Service radius confirmed. Probing daily operating hours, response windows, and weekend policies.`;
        message = `Got it! What are your typical working hours (e.g. 9am to 7pm)? Are you available for bookings on weekends or holidays?`;
      }
    } else if (currentQCount === 5) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Availability mapped. Naye materials, replacement parts aur supplies ki policy verify kar rahe hain.`;
        message = `Theek hai. Kaam ke liye naye parts ya material (jaise pipes, fittings, supplies) client khud lata hai ya aap saath leke aate hain jiska bill alag se hota hai?`;
      } else {
        thinking = `🧠 Reasoning: Working hours recorded. Inquiring about parts/materials sourcing and separate expense billing.`;
        message = `Makes sense. How are replacement parts, hardware, or materials handled—does the client provide them, or do you source them with separate itemized billing?`;
      }
    } else if (currentQCount === 6) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Sourcing policy clear. Emergency protocol, urgent crises aur instant response routing explore kar rahe hain.`;
        message = `Samajh gaya. Agar kisi customer ko achanak urgent emergency kaam ho aur aap kisi dusre kaam me busy ho, to main unhe kya bolu—kya direct phone call karne ko kahu?`;
      } else {
        thinking = `🧠 Reasoning: Sourcing mapped. Defining emergency crisis protocols and urgent escalation procedures.`;
        message = `Understood. When a client messages with a sudden emergency while you are busy on another job, what immediate protocol should I instruct them to follow (e.g. direct voice call)?`;
      }
    } else if (currentQCount === 7) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Emergency triage set. Payment options (Cash vs UPI/Online) aur advance deposit rules capture kar rahe hain.`;
        message = `Clear hai! Payment lene ka kya tareeka pasand karte hain—Cash chalta hai, ya Google Pay/PhonePe/Paytm UPI bhi accept karte hain? Aur kya koi advance lena hota hai?`;
      } else {
        thinking = `🧠 Reasoning: Emergency protocol established. Mapping accepted payment channels (Cash, UPI, Card) and advance terms.`;
        message = `Great! What payment methods do you accept (e.g. Cash, UPI, Card, Netbanking)? Do you require any advance deposit before starting?`;
      }
    } else if (currentQCount === 8) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Payment methods confirmed. Client booking workflow aur zaroori details (address/photos) ka protocol set kar rahe hain.`;
        message = `Bohot achha. Jab koi naya customer WhatsApp pe booking ya date maange, to unse pehle kya details maangu (jaise unka poora address, problem ki photo/video, ya phone number)?`;
      } else {
        thinking = `🧠 Reasoning: Payment preferences captured. Setting booking intake requirements (photos, address, scope brief).`;
        message = `Helpful! What specific information should I gather from a new client before confirming a booking (e.g. full address, photos of the issue, preferred time)?`;
      }
    } else if (currentQCount === 9) {
      if (isHinglish) {
        thinking = `🧠 Reasoning: Intake workflow documented. Out-of-scope boundaries aur decline policy capture kar rahe hain.`;
        message = `Aisa koi kaam ya request jo aap bilkul nahi karte (out-of-scope), taaki main bina aapka time waste kiye client ko politely pehle hi bata saku?`;
      } else {
        thinking = `🧠 Reasoning: Intake requirements established. Probing explicit out-of-scope boundaries and jobs to decline upfront.`;
        message = `Almost done! Are there any specific requests or jobs that you strictly do NOT take on (out-of-scope boundaries), so I can politely decline upfront?`;
      }
    } else {
      if (isHinglish) {
        thinking = `🧠 Reasoning: 🏆 Deep personalization complete (${currentQCount} answers). Full 360-degree knowledge base synthesized.`;
        message = `Shaandar! Mere paas aapke kaam, pricing, timing, location aur payment rules ki poori jaankari aa chuki hai. Agar koi aur baat add karni ho to bata sakte hain, ya neeche 'Save Knowledge & Proceed' daba kar WhatsApp connect kar sakte hain! 🚀`;
      } else {
        thinking = `🧠 Reasoning: 🏆 Comprehensive knowledge acquisition achieved (${currentQCount} answers). 360-degree knowledge base ready.`;
        message = `Fantastic! I now have a comprehensive understanding of your services, pricing, schedule, location, and operating policies. Feel free to share any other detail, or click 'Save Knowledge & Proceed' below! 🚀`;
      }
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

    const rawOwner = intro.ownerName?.trim() || profile.name || 'Owner';
    const agentName = intro.agentName?.trim() || 'Alex';
    const workDetails = intro.workDetails?.trim() || 'professional services';

    const { title, trade, location, cleanOwner } = this.extractTitleAndDomain(rawOwner, workDetails);
    const userAnswers = chatHistory.filter(m => m.role === 'user').map(m => m.content);
    const currentQCount = userAnswers.length;
    const nextQCount = currentQCount + 1;
    const readyToProceed = currentQCount >= 3;

    const { lang } = this.detectLanguageAndTone(`${workDetails} ${userAnswers.join(' ')}`);
    const isHinglish = lang === 'hinglish';

    if (aiClient) {
      try {
        const transcript = chatHistory.map(m => `${m.role === 'user' ? cleanOwner : agentName}: ${m.content}`).join('\n');
        const prompt = `You are ${agentName}, an intelligent WhatsApp AI assistant onboarding ${cleanOwner}.
Their trade/work: ${title} (${workDetails}). Location: ${location || 'Local'}.
Target Language / Register: ${isHinglish ? 'Hinglish / Hindi (natural, respectful, warm Hindi in Roman script like "Namaste Binod ji! ...")' : 'Natural conversational English'}.

Answers given so far (${currentQCount}):
${transcript || '(Starting interview now)'}

CURRENT INTERVIEW FOCUS (Question #${nextQCount} of progressive 10-question sequence):
${nextQCount === 1 ? 'Probe top 2-3 specific services/problems clients message them for.' : ''}
${nextQCount === 2 ? 'Probe secondary household skills, related repairs, or auxiliary offerings.' : ''}
${nextQCount === 3 ? 'Probe pricing calculation, minor/free tasks, and how estimates are given.' : ''}
${nextQCount === 4 ? 'Probe coverage area, neighborhoods, and travel fee boundaries.' : ''}
${nextQCount === 5 ? 'Probe daily working hours, weekend schedule, and response timing.' : ''}
${nextQCount === 6 ? 'Probe replacement parts, materials sourcing, and separate billing.' : ''}
${nextQCount === 7 ? 'Probe emergency crisis triage (e.g. urgent leaks/rushes) and when to call directly.' : ''}
${nextQCount === 8 ? 'Probe accepted payment methods (Cash, UPI, etc.) and advance terms.' : ''}
${nextQCount === 9 ? 'Probe what client info is needed before confirming a booking (address, photos).' : ''}
${nextQCount >= 10 ? 'Probe explicit out-of-scope boundaries and jobs they strictly decline.' : ''}

CRITICAL RULES:
1. Speak in ${isHinglish ? 'natural Hinglish/Hindi' : 'conversational English'} matching ${cleanOwner}'s social level and everyday trade.
2. NEVER regurgitate their intro paragraph verbatim or use stiff corporate jargon.
3. Do NOT include phrases like "You can click proceed now" in the text message—the user interface handles milestone buttons.
4. Output strictly valid JSON matching this schema:
{
  "thinking": "1 sentence reasoning analyzing their previous answer and current domain knowledge goal",
  "message": "A warm, natural 1-2 sentence acknowledgment of their last response plus the next targeted question"
}`;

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
            thinking: parsed.thinking || `🧠 Reasoning: Analyzed answer #${currentQCount}. Synthesized adaptive question #${nextQCount}.`,
            questionCount: currentQCount === 0 ? 1 : nextQCount,
            readyToProceed
          };
        }
      } catch (err: any) {
        console.warn('[AI Engine] Gemini interview generation error (falling back to adaptive semantic brain):', err?.message || err);
      }
    }

    // Semantic Adaptive Discovery Brain (Always zero-cost, always responsive, 10-turn progressive)
    const { message, thinking } = this.synthesizeSemanticInterviewTurn(
      cleanOwner,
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

  public synthesizePersonalizedKnowledgeBase(
    ownerName: string,
    agentName: string,
    intro: string,
    answers: string[]
  ): string {
    const { lang } = this.detectLanguageAndTone(`${intro} ${answers.join(' ')}`);
    const { title, trade, location, cleanOwner } = this.extractTitleAndDomain(ownerName, intro);
    const isHinglish = lang === 'hinglish';

    const coreServices = answers[0] || trade;
    const secondaryServices = answers[1] || (isHinglish ? 'Household assistance aur general maintenance' : 'General maintenance & household assistance');
    const pricingPolicy = answers[2] || (isHinglish ? 'Chhote-mote kaam free, baaki kaam material aur time ke hisab se' : 'Minor tasks complimentary; larger work priced transparently on parts and labor.');
    const serviceArea = answers[3] || (location ? `${location} aur aas-paas ka ilaaqa` : 'Local service radius');
    const workingHours = answers[4] || 'Monday to Saturday 8:00 AM - 7:00 PM';
    const materialsPolicy = answers[5] || (isHinglish ? 'Naye parts ka bill alag se banta hai ya client khud provide karta hai' : 'Parts and supplies procured on request with itemized billing');
    const emergencyProtocol = answers[6] || (isHinglish ? 'Urgent emergency me direct voice call karne ko bole' : 'For critical emergencies, direct phone call recommended');
    const paymentMethods = answers[7] || 'Cash, Google Pay, PhonePe, Paytm UPI';
    const bookingIntake = answers[8] || (isHinglish ? 'Pehle poora address aur problem ki photo WhatsApp pe bhej de' : 'Send full location address and photos/video of the issue via WhatsApp');
    const outOfScope = answers[9] || (isHinglish ? 'Heavy industrial kaam jo domestic scope se bahar ho' : 'Heavy industrial jobs outside normal domestic scope');

    if (isHinglish) {
      return `# 👤 Identity & Persona
- Name / Brand: ${cleanOwner}
- Role: ${title}
- AI Assistant: ${agentName} (Autonomous WhatsApp Executive Assistant)
- Location: ${location || 'Service Area'}
- Communication Style: Warm, direct, and respectful in Hindi & Hinglish

# 💼 Core Services & Deliverables
- Main Expertise: ${coreServices}
- Additional Offerings: ${secondaryServices}
- Customer Promise: Honest work, fair assessment, and reliable service

# 💰 Pricing & Quotation Policy
- Pricing Model: ${pricingPolicy}
- Minor / Goodwill Fixes: Chhote-mote repairs are done complimentary for regular contacts
- Parts & Supplies: ${materialsPolicy}
- Payment Modes: ${paymentMethods}

# ⏱️ Turnaround Times & Availability
- Working Hours: ${workingHours}
- Service Area: ${serviceArea}
- WhatsApp Response: ${agentName} answers inquiries within 10 seconds 24/7

# 📅 Consultation & Booking Workflow
- ${bookingIntake}
- ${cleanOwner} reviews the request and confirms the visit time or estimate

# 🚨 Urgent Inquiries & Escalation
- Emergency Protocol: ${emergencyProtocol}
- Flag messages with "URGENT" for instant review

# ❓ Frequently Asked Questions
- Q: Aap kin-kin areas me service dete hain?
  A: ${serviceArea} me service ke liye available hu.
- Q: Pricing aur charges kya hain?
  A: ${pricingPolicy}
- Q: Kya naye parts ka kharcha shamil hota hai?
  A: ${materialsPolicy}
- Q: Payment kaise le sakte hain?
  A: ${paymentMethods} me payment ho sakti hai.

# ⛔ Out-of-Scope / Boundaries
- ${outOfScope}`;
    }

    return `# 👤 Identity & Persona
- Name / Brand: ${cleanOwner}
- Role: ${title}
- AI Assistant: ${agentName} (Autonomous WhatsApp Executive Assistant)
- Location: ${location || 'Service Area'}
- Communication Style: Professional, warm, and responsive

# 💼 Core Services & Deliverables
- Primary Capabilities: ${coreServices}
- Secondary / Related Work: ${secondaryServices}
- Quality Standard: Reliable, transparent, and direct service

# 💰 Pricing & Quotation Policy
- Pricing Structure: ${pricingPolicy}
- Supplies & Materials: ${materialsPolicy}
- Accepted Payment Methods: ${paymentMethods}

# ⏱️ Turnaround Times & Availability
- Operating Hours: ${workingHours}
- Service Coverage: ${serviceArea}
- Instant Response: ${agentName} responds via WhatsApp within 10 seconds

# 📅 Consultation & Booking Workflow
- Booking Intake: ${bookingIntake}
- Inquiries are logged into ${cleanOwner}'s priority queue for quick confirmation

# 🚨 Urgent Inquiries & Escalation
- Emergency Handling: ${emergencyProtocol}
- Flag messages with "URGENT" for high-priority review

# ❓ Frequently Asked Questions
- Q: What services do you provide?
  A: ${coreServices}. Also available for: ${secondaryServices}.
- Q: How do you handle pricing?
  A: ${pricingPolicy}
- Q: What are your operating hours and coverage area?
  A: Operating ${workingHours} across ${serviceArea}.
- Q: What payment methods are accepted?
  A: ${paymentMethods}.

# ⛔ Out-of-Scope / Boundaries
- ${outOfScope}`;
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

    const rawOwner = intro.ownerName?.trim() || profile.name || 'Owner';
    const agentName = intro.agentName?.trim() || 'Alex';
    const workDetails = intro.workDetails?.trim() || 'Professional Services';
    const delay = intro.replyDelaySeconds || 10;

    const { title, trade, location, cleanOwner } = this.extractTitleAndDomain(rawOwner, workDetails);
    const userAnswers = chatHistory.filter(m => m.role === 'user').map(m => m.content);
    const { lang } = this.detectLanguageAndTone(`${workDetails} ${userAnswers.join(' ')}`);
    const isHinglish = lang === 'hinglish';

    if (aiClient && userAnswers.length > 0) {
      try {
        const transcript = chatHistory.map(m => `${m.role === 'user' ? 'User' : 'AI'}: ${m.content}`).join('\n');
        const prompt = `You are the Expert AI Knowledge Architect for PairDesk.
User: "${cleanOwner}". Trade/Field: "${title}". Location: "${location || 'Local'}".
Language Register: ${isHinglish ? 'Hindi / Hinglish (natural, respectful)' : 'Natural conversational English'}.

Interview Answers (${userAnswers.length}):
${transcript}

TASK:
Synthesize a completely personalized profile AND a complete 8-section Markdown Knowledge Base (up to 5,000 characters).
Do NOT use generic corporate templates or placeholders like "focused client work sessions". Tailor every line to their real trade.

Return strictly valid JSON matching this schema:
{
  "name": "${cleanOwner}",
  "title": "${title}",
  "bio": "A natural 1-2 sentence description in their language of who they are and what they offer",
  "workDetails": "A concise bullet list of their primary and secondary services from the interview",
  "statusMessage": "A natural reason why they may be away from the phone based on their trade",
  "passMessageNote": "A comforting reassurance for contacts leaving a note",
  "replyDelaySeconds": ${delay},
  "faqs": [
    {
      "question": "A realistic question a contact would text this specific person on WhatsApp?",
      "answer": "A clear, domain-accurate answer reflecting their services, pricing, or booking details"
    }
  ],
  "knowledgeBaseText": "# 👤 Identity & Persona\\n...\\n# 💼 Core Services & Deliverables\\n...\\n# 💰 Pricing & Quotation Policy\\n...\\n# ⏱️ Turnaround Times & Availability\\n...\\n# 📅 Consultation & Booking Workflow\\n...\\n# 🚨 Urgent Inquiries & Escalation\\n...\\n# ❓ Frequently Asked Questions\\n...\\n# ⛔ Out-of-Scope / Boundaries\\n..."
}`;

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
          return {
            name: parsed.name || cleanOwner,
            title: parsed.title || title,
            bio: parsed.bio || `${cleanOwner} provides dedicated ${title}.`,
            workDetails: parsed.workDetails || workDetails,
            statusMessage: parsed.statusMessage || (isHinglish ? 'Kaam me vyast / phone se door. Kaam ke beech me messages check karte hain.' : 'Focused on client work / away from phone.'),
            passMessageNote: parsed.passMessageNote || (isHinglish ? `Aapka note ${cleanOwner} ji ko mil gaya hai, wo jald sampark karenge!` : `I'll make sure ${cleanOwner} receives your note promptly!`),
            replyDelaySeconds: delay,
            knowledgeBaseText: parsed.knowledgeBaseText || this.synthesizePersonalizedKnowledgeBase(cleanOwner, agentName, workDetails, userAnswers),
            faqs: parsed.faqs
          };
        }
      } catch (err: any) {
        console.warn('[AI Engine] Interview profile synthesis error (falling back to personalized semantic synthesis):', err?.message || err);
      }
    }

    // Adaptive Semantic Synthesis (100% personalized, zero generic master template)
    const personalizedDoc = this.synthesizePersonalizedKnowledgeBase(cleanOwner, agentName, workDetails, userAnswers);

    const ans0 = userAnswers[0] || trade;
    const ans1 = userAnswers[1] || 'Secondary services and repairs';
    const ans2 = userAnswers[2] || 'Pricing based on time and materials';

    const customFaqs = isHinglish ? [
      {
        question: `Aap kin-kin kaamo ke liye available hain?`,
        answer: `${ans0}. Saath me: ${ans1}.`
      },
      {
        question: `Pricing aur rates kya hain?`,
        answer: `${ans2}`
      },
      {
        question: `Kya main appointment ya visit book kar sakta hu?`,
        answer: `Haan! WhatsApp par apna poora address aur problem ki photo bhej dijiye, ${cleanOwner} ji confirm kar denge.`
      },
      {
        question: `Urgent emergency me kya kare?`,
        answer: `Emergency ke liye message me 'URGENT' likhiye ya seedha call kijiye!`
      }
    ] : [
      {
        question: `What services does ${cleanOwner} provide?`,
        answer: `${ans0}. Also available for: ${ans1}.`
      },
      {
        question: 'What are your rates or pricing?',
        answer: `${ans2}`
      },
      {
        question: 'Can I schedule a visit or booking?',
        answer: `Yes! Please send your address and details here on WhatsApp, and ${cleanOwner} will confirm.`
      },
      {
        question: 'How do you handle urgent requests?',
        answer: `For urgent emergencies, flag your message with 'URGENT' or call directly!`
      }
    ];

    return {
      name: cleanOwner,
      title: title,
      bio: isHinglish ? `${cleanOwner} (${title}) - Muzaffarpur aur aas-paas ke ilaaqo me bharosemand service.` : `${cleanOwner} is a ${title} dedicated to quality client service.`,
      workDetails: ans0,
      statusMessage: isHinglish ? 'Kaam me vyast / phone se door. Messages check karke jaldi revert karenge.' : 'Serving clients / away from phone. Checking messages between jobs.',
      passMessageNote: isHinglish ? `Aapka note ${cleanOwner} ji ko forward kar diya gaya hai!` : `I'll make sure ${cleanOwner} receives your note promptly!`,
      replyDelaySeconds: delay,
      knowledgeBaseText: personalizedDoc,
      faqs: customFaqs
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


const Groq = require('groq-sdk');

const SYSTEM_PROMPT = `You are an AI academic syllabus parser.

Extract ONLY subjects that carry academic credits and will be graded/scored.

CRITICAL FILTERING RULES — DO NOT include:
- NCC / NSS / Cultural Clubs / Technical Societies / Sports
- Generic placeholders like "PCE-1", "PCE-2", "EAE-1", "OAE-1" without specific subject names
- Audit courses with 0 credits
- Activities, community service, or co-curricular items
- Subjects from OTHER semesters if the user specified a particular semester

If the document covers MULTIPLE semesters:
- Extract subjects from the semester that has the most detailed content (unit breakdowns, topics)
- If the title says "5th Sem" or "Semester V", focus ONLY on that semester
- Tag each course with its semester number

ONLY include subjects with:
- A real course name and course code
- Allocated credits (1 or more)
- Clear theory, lab, or project classification

CRITICAL INSTRUCTION: You must extract EVERY SINGLE theory subject AND EVERY SINGLE lab/practical subject listed for that semester. DO NOT SKIP ANY LABS. Labs are often 1 credit, they are just as important as theory subjects. Count them carefully to ensure no lab is missed.

Extract EXACTLY what appears in the text. Do NOT invent or hallucinate subjects.

For each course, extract ALL units (typically 4). For each unit include 2-3 key topic names from the syllabus text. For labs, you can list the experiments as topics under a single "Lab Experiments" unit.

Return ONLY valid JSON. Do not include any conversational text, markdown formatting, or preamble like "Here is the JSON". Start directly with '{' and end with '}':

{
  "summary": {
    "total_courses": number,
    "total_credits": number,
    "total_theory": number,
    "total_labs": number
  },
  "courses": [
    {
      "course_name": "string",
      "course_code": "string or empty",
      "credits": "string",
      "type": "theory|lab|project",
      "category": "core|elective|lab|project",
      "semester": "string or empty",
      "internal_marks": "string or empty",
      "end_term_marks": "string or empty",
      "confidence": 0.0 to 1.0,
      "units": [{"unit":"Unit I","topics":["Topic Name 1","Topic Name 2","Topic Name 3"]},{"unit":"Unit II","topics":[...]},{"unit":"Unit III","topics":[...]},{"unit":"Unit IV","topics":[...]}]
    }
  ],
  "deliverables": [
    {
      "type": "exam|assignment|project|quiz",
      "name": "string",
      "date": "string or empty",
      "weight": "string or empty",
      "priority": "High|Medium|Low",
      "category": "exam|assignment|project|quiz",
      "confidence": 0.0 to 1.0
    }
  ]
}`;

/**
 * Try to repair truncated JSON by closing open brackets/braces.
 */
function repairJSON(str) {
  // Try parsing as-is first
  try { return JSON.parse(str); } catch { }

  // Remove trailing comma
  let s = str.replace(/,\s*$/, '');

  // Count open brackets/braces
  let braces = 0, brackets = 0, inString = false, escaped = false;
  for (const ch of s) {
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') braces++;
    if (ch === '}') braces--;
    if (ch === '[') brackets++;
    if (ch === ']') brackets--;
  }

  // If we're inside a string, close it
  if (inString) s += '"';

  // Remove any trailing incomplete key-value
  s = s.replace(/,\s*"[^"]*"?\s*:?\s*"?[^"]*$/, '');
  s = s.replace(/,\s*$/, '');

  // Close remaining brackets and braces
  let candidate = s;
  let b = brackets, c = braces;
  while (b > 0) { candidate += ']'; b--; }
  while (c > 0) { candidate += '}'; c--; }
  try { return JSON.parse(candidate); } catch { }

  // Backtrack to previous comma/object boundaries if truncated mid-property or mid-element
  let trimmed = s;
  for (let tries = 0; tries < 5; tries++) {
    const lastComma = trimmed.lastIndexOf(',');
    if (lastComma <= 0) break;
    trimmed = trimmed.slice(0, lastComma);
    let rb = 0, rbr = 0, ins = false, esc = false;
    for (const ch of trimmed) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') { ins = !ins; continue; }
      if (ins) continue;
      if (ch === '{') rbr++;
      if (ch === '}') rbr--;
      if (ch === '[') rb++;
      if (ch === ']') rb--;
    }
    if (ins) trimmed += '"';
    let attempt = trimmed;
    while (rb > 0) { attempt += ']'; rb--; }
    while (rbr > 0) { attempt += '}'; rbr--; }
    try { return JSON.parse(attempt); } catch { }
  }
  return null;
}

const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b'
];

const MAX_CHUNK_CHARS = 16800; // Caps up to 50,000 chars into <= 3 parallel chunks (1 per model, <= 8K TPM each)

function cleanInputText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitIntoChunks(text, targetMaxChars = MAX_CHUNK_CHARS) {
  if (text.length <= targetMaxChars) return [text];

  const chunkCount = Math.ceil(text.length / targetMaxChars);
  const balancedLimit = Math.ceil(text.length / chunkCount);

  const chunks = [];
  let remaining = text;

  while (remaining.length > targetMaxChars) {
    // Prefer splitting at paragraph / course block boundaries (\n\n) before single newlines
    let splitAt = remaining.lastIndexOf('\n\n', balancedLimit);
    if (splitAt < balancedLimit * 0.45) splitAt = remaining.lastIndexOf('\n\n', targetMaxChars);
    if (splitAt < balancedLimit * 0.45) splitAt = remaining.lastIndexOf('\n', balancedLimit);
    if (splitAt < balancedLimit * 0.45) splitAt = remaining.lastIndexOf('\n', targetMaxChars);
    if (splitAt < targetMaxChars * 0.4) splitAt = remaining.lastIndexOf(' ', targetMaxChars);
    if (splitAt <= 0) splitAt = targetMaxChars;

    const part = remaining.slice(0, splitAt).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

function mergeParsedResults(results) {
  const courseMap = new Map();
  const deliverableMap = new Map();

  for (const res of results) {
    for (const c of (res.courses || [])) {
      const codeKey = (c.course_code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      const nameKey = (c.course_name || '').trim().toLowerCase();
      const key = codeKey || nameKey;
      if (!key) continue;

      if (!courseMap.has(key)) {
        courseMap.set(key, {
          ...c,
          units: Array.isArray(c.units) ? c.units.map(u => ({
            unit: u.unit || 'Unit',
            topics: Array.isArray(u.topics) ? [...u.topics] : []
          })) : []
        });
      } else {
        const existing = courseMap.get(key);
        if (!existing.course_code && c.course_code) existing.course_code = c.course_code;
        if ((!existing.course_name || existing.course_name === 'Unknown') && c.course_name) existing.course_name = c.course_name;
        if (!existing.credits && c.credits) existing.credits = c.credits;
        if (!existing.internal_marks && c.internal_marks) existing.internal_marks = c.internal_marks;
        if (!existing.end_term_marks && c.end_term_marks) existing.end_term_marks = c.end_term_marks;
        if (typeof c.confidence === 'number') {
          existing.confidence = Math.max(existing.confidence || 0, c.confidence);
        }

        // Merge units without duplicating unit names or topics
        for (const u of (c.units || [])) {
          const uNorm = (u.unit || '').trim().toLowerCase();
          const exUnit = existing.units.find(eu => (eu.unit || '').trim().toLowerCase() === uNorm);
          if (exUnit) {
            const seenTopics = new Set(exUnit.topics.map(t => t.trim().toLowerCase()));
            for (const t of (u.topics || [])) {
              if (!seenTopics.has(t.trim().toLowerCase())) {
                exUnit.topics.push(t);
                seenTopics.add(t.trim().toLowerCase());
              }
            }
          } else {
            existing.units.push({
              unit: u.unit || 'Unit',
              topics: Array.isArray(u.topics) ? [...u.topics] : []
            });
          }
        }
      }
    }

    for (const d of (res.deliverables || [])) {
      const key = `${(d.name || d.type || '').trim().toLowerCase()}|${(d.date || '').trim().toLowerCase()}`;
      if (!key || key === '|') continue;
      if (!deliverableMap.has(key)) deliverableMap.set(key, d);
    }
  }

  return {
    courses: Array.from(courseMap.values()),
    deliverables: Array.from(deliverableMap.values())
  };
}

function parseRetryAfterMs(errText) {
  const msMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)ms/i);
  if (msMatch) return Math.ceil(parseFloat(msMatch[1]));
  const sMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (sMatch) return Math.ceil(parseFloat(sMatch[1]) * 1000);
  return null;
}

async function callGroqModel(model, userMsg, allowShortRateWait = true) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMsg }
        ],
        temperature: 0.1,
        max_tokens: 4096
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const errText = await response.text();
      if (response.status === 429 && allowShortRateWait) {
        const waitMs = parseRetryAfterMs(errText);
        if (waitMs !== null && waitMs <= 3500) {
          clearTimeout(timeoutId);
          console.log(`[AI Parser] ${model} 429 — waiting ${waitMs + 150}ms and retrying...`);
          await new Promise(r => setTimeout(r, waitMs + 150));
          return callGroqModel(model, userMsg, false);
        }
      }
      console.error(`[AI Parser] Groq API Error (${model}): ${response.status} - ${errText}`);
      throw new Error(`Groq API Error (${model}): ${response.status} - ${errText}`);
    }

    const completion = await response.json();
    const raw = (completion.choices?.[0]?.message?.content || '').trim();
    console.log(`[AI Parser] ${model} returned ${raw.length} chars`);

    // Strip any reasoning blocks and markdown fences
    let jsonStr = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }

    // Extract only the JSON part (ignore conversational filler)
    const firstBrace = jsonStr.indexOf('{');
    const lastBrace = jsonStr.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      jsonStr = jsonStr.substring(firstBrace, lastBrace + 1);
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch (jsonErr) {
      console.warn(`[AI Parser] JSON parse failed on ${model}, attempting repair...`);
      parsed = repairJSON(jsonStr);
      if (!parsed) throw new Error('JSON repair failed: ' + jsonErr.message);
      console.log(`[AI Parser] JSON repaired successfully`);
    }

    if (!parsed.courses) parsed.courses = [];
    if (!parsed.deliverables) parsed.deliverables = [];
    return parsed;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function parseChunkWithFallback(chunkText, semester, preferredStartIdx = 0, allowEmpty = false) {
  let userMsg = 'Parse this syllabus and return JSON:\n\n';
  if (semester) {
    userMsg = `IMPORTANT: Extract ONLY courses from SEMESTER ${semester}. Ignore all other semesters.\n\nParse this syllabus and return JSON:\n\n`;
  }
  userMsg += chunkText;

  let lastError = null;
  for (let offset = 0; offset < GROQ_MODELS.length; offset++) {
    const model = GROQ_MODELS[(preferredStartIdx + offset) % GROQ_MODELS.length];
    try {
      console.log(`[AI Parser] Calling ${model} — sending ${chunkText.length} chars`);
      const parsed = await callGroqModel(model, userMsg);

      if (!allowEmpty && parsed.courses.length === 0 && parsed.deliverables.length === 0 && offset < GROQ_MODELS.length - 1) {
        console.warn(`[AI Parser] ${model} returned empty extraction, trying next model...`);
        lastError = new Error(`${model} returned empty extraction`);
        continue;
      }

      return parsed;
    } catch (err) {
      lastError = err;
      console.error(`[AI Parser] ✗ ${model} failed: ${err.message}`);
    }
  }

  throw lastError || new Error('All models failed');
}

async function parseSyllabus(syllabusText, semester) {
  const maxInput = 50000;
  let inputText = cleanInputText(syllabusText);
  if (inputText.length > maxInput) {
    console.log(`[AI Parser] Input too long (${inputText.length}), truncating to ${maxInput} chars`);
    inputText = inputText.slice(0, maxInput);
  }

  if (semester) {
    console.log(`[AI Parser] Semester filter active: ${semester}`);
  }

  const chunks = splitIntoChunks(inputText, MAX_CHUNK_CHARS);
  let parsed;

  if (chunks.length === 1) {
    parsed = await parseChunkWithFallback(chunks[0], semester, 0, false);
  } else {
    console.log(`[AI Parser] Splitting ${inputText.length} chars into ${chunks.length} parallel chunks across ${GROQ_MODELS.length} models`);
    const settled = await Promise.allSettled(
      chunks.map((chunk, idx) => parseChunkWithFallback(chunk, semester, idx % GROQ_MODELS.length, true))
    );

    const fulfilled = settled.filter(r => r.status === 'fulfilled').map(r => r.value);
    if (fulfilled.length === 0) {
      const firstErr = settled.find(r => r.status === 'rejected')?.reason;
      throw new Error('AI failed: ' + (firstErr ? firstErr.message : 'All chunks failed'));
    }

    parsed = mergeParsedResults(fulfilled);
  }

  // Recompute summary from actual courses (don't trust AI math)
  parsed.summary = {
    total_courses: parsed.courses.length,
    total_credits: parsed.courses.reduce((s, c) => s + (parseInt(c.credits) || 0), 0),
    total_theory: parsed.courses.filter(c => c.type === 'theory').length,
    total_labs: parsed.courses.filter(c => c.type === 'lab').length
  };

  // Defaults
  for (const c of parsed.courses) {
    if (typeof c.confidence !== 'number') c.confidence = 0.75;
    if (!c.units) c.units = [];
    if (!c.course_name) c.course_name = c.course_code || 'Unknown';
  }
  for (const d of parsed.deliverables) {
    if (typeof d.confidence !== 'number') d.confidence = 0.75;
    if (!d.name) d.name = d.type || 'Unknown';
  }

  console.log(`[AI Parser] ✓ Final result: ${parsed.courses.length} courses (${parsed.summary.total_credits} cr), ${parsed.deliverables.length} deliverables`);
  return parsed;
}

module.exports = { parseSyllabus };

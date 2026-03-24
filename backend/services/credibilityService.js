// services/credibilityService.js
const { CredibilityScore } = require("../models");
const { callGemini } = require("./aiService");

// Trusted source list with baseline scores
const SOURCE_REPUTATION = {
  "Reuters": 95, "AP News": 95, "Associated Press": 95,
  "BBC": 90, "BBC News": 90,
  "The Guardian": 85, "Guardian": 85,
  "NYT": 88, "New York Times": 88,
  "WSJ": 88, "Wall Street Journal": 88,
  "Nature": 98, "Science": 98,
  "MIT Technology Review": 90, "MIT Tech Review": 90,
  "Financial Times": 88,
  "NPR": 87, "PBS": 86,
  "Bloomberg": 87,
};

function getSourceScore(sourceName = "") {
  const name = sourceName.trim();
  if (SOURCE_REPUTATION[name]) return SOURCE_REPUTATION[name];
  // Partial match
  const key = Object.keys(SOURCE_REPUTATION).find(k => name.toLowerCase().includes(k.toLowerCase()));
  return key ? SOURCE_REPUTATION[key] : 60; // unknown = neutral
}

function detectClickbait(headline = "") {
  const patterns = [
    /you won't believe/i, /shocking/i, /mind-blowing/i, /!!+/,
    /\?\?\?+/, /must see/i, /this is why/i, /what happened next/i,
  ];
  const hits = patterns.filter(p => p.test(headline)).length;
  return Math.max(0, 100 - hits * 20); // higher = less clickbait
}

async function computeCredibility(article) {
  // Cache check
  try {
    const cached = await CredibilityScore.findOne({ articleId: article.id });
    if (cached) return cached.toObject();
  } catch (_) {}

  const sourceScore = getSourceScore(article.source);
  const clickbaitScore = detectClickbait(article.headline);

  // Use Gemini for sentiment/bias analysis
  let sentimentBias = 70;
  let factDensity = 70;
  let explanation = "Automated credibility analysis.";

  try {
    const system = "You evaluate news article credibility. Return ONLY valid JSON, no markdown.";
    const userMessage = `Headline: "${article.headline}"\nSummary: "${article.summary}"\nSource: ${article.source}

Return: {
  "sentimentBias": 0-100 (100=very neutral, 0=highly biased),
  "factDensity": 0-100 (100=very factual, 0=mostly opinion),
  "explanation": "1 sentence credibility assessment"
}`;

    const raw = await callGemini(system, userMessage, 400);
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
    sentimentBias = parsed.sentimentBias ?? 70;
    factDensity = parsed.factDensity ?? 70;
    explanation = parsed.explanation || explanation;
  } catch (_) {}

  // Composite score
  const score = Math.round(
    sourceScore * 0.40 +
    clickbaitScore * 0.20 +
    sentimentBias * 0.20 +
    factDensity * 0.20
  );

  const label = score >= 80 ? "High" : score >= 60 ? "Medium" : "Low";

  const result = {
    articleId: article.id,
    score,
    label,
    factors: { sourceReputation: sourceScore, sentimentBias, factDensity, clickbaitScore },
    explanation,
  };

  // Cache
  try {
    await CredibilityScore.findOneAndUpdate({ articleId: article.id }, result, { upsert: true });
  } catch (_) {}

  return result;
}

module.exports = { computeCredibility };

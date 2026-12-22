const MONTHS = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\s*[:=]?\s*(-?\d+(?:\.\d+)?)/gi;
const MONTH_LABELS = { jan:"January",feb:"February",mar:"March",apr:"April",may:"May",jun:"June",jul:"July",aug:"August",sep:"September",oct:"October",nov:"November",dec:"December" };
const FENCE=String.fromCharCode(96).repeat(3);
export function buildFallbackComparisonChart(message, reply = "") {
  const prompt=String(message||""), response=String(reply||"");
  if (!/\b(compare|comparison|analyse|analyze|analysis|trend|sales figures|figures)\b/i.test(prompt)) return null;
  if (/\b(text only|no chart|without (?:a )?chart|skip (?:the )?chart)\b/i.test(prompt) || response.includes(FENCE+"astra-chart")) return null;
  const points=[], seen=new Set();
  for (const match of prompt.matchAll(MONTHS)) {
    const key=match[1].slice(0,3).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const value=Number(match[2]);
    if (Number.isFinite(value)) points.push({month:MONTH_LABELS[key],sales:value});
  }
  if (points.length<2) return null;
  return {chartType:"line",title:"Monthly sales comparison",xKey:"month",xAxisLabel:"Month",yAxisLabel:"Sales",series:[{dataKey:"sales",label:"Sales"}],data:points};
}
export function ensureNativeComparisonChart(reply,message) {
  const text=String(reply||"").trimEnd(), chart=buildFallbackComparisonChart(message,text);
  return chart ? text+"\n\n"+FENCE+"astra-chart\n"+JSON.stringify(chart)+"\n"+FENCE : text;
}
const STOP_WORDS=new Set(["about","after","again","also","and","are","because","before","being","between","can","could","does","doing","for","from","have","here","into","just","make","more","most","only","please","should","that","their","them","then","there","these","they","this","those","through","under","using","very","want","what","when","where","which","with","would","your"]);
export function isDocumentRelevantToQuestion(name,source,question) {
  const prompt=String(question||"").trim().toLowerCase();
  if (!prompt) return true;
  const filename=String(name||"").trim().toLowerCase();
  if (filename && prompt.includes(filename)) return true;
  if (/\b(document|file|attachment|uploaded|this code|the code|code in|script|function|debug|bug|fix this|review this|summari[sz]e|read this|analyse this|analyze this)\b/i.test(prompt)) return true;
  const promptTerms=new Set((prompt.match(/[a-z][a-z0-9_]{3,}/g)||[]).filter(term=>!STOP_WORDS.has(term)));
  const sourceTerms=new Set((String(source||"").toLowerCase().match(/[a-z][a-z0-9_]{3,}/g)||[]));
  let overlap=0; for(const term of promptTerms) if(sourceTerms.has(term)) overlap++;
  return overlap>=2 || [...promptTerms].some(term=>term.length>=9&&sourceTerms.has(term));
}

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
  return {chartType:"bar",title:"Monthly sales comparison",xKey:"month",xAxisLabel:"Month",yAxisLabel:"Sales",series:[{dataKey:"sales",label:"Sales"}],data:points};
}
function normalizeChartSpec(source) {
  let chart;
  try {
    if (String(source || "").length > 30000) return null;
    chart = JSON.parse(source);
  } catch { return null; }
  if (!chart || typeof chart !== "object" || Array.isArray(chart) ||
      !Array.isArray(chart.data) || chart.data.length < 2 || chart.data.length > 80 ||
      !Array.isArray(chart.series) || chart.series.length < 1 || chart.series.length > 6 ||
      chart.data.some(row => !row || typeof row !== "object" || Array.isArray(row))) return null;

  const rawType = String(chart.chartType || "").toLowerCase();
  const chartType = ["histogram", "column", "column chart"].includes(rawType) ? "bar" : rawType;
  if (!["bar", "line", "scatter", "pie"].includes(chartType)) return null;
  const candidateSeries = chart.series.map(item => ({
    dataKey: typeof item?.dataKey === "string" ? item.dataKey :
      typeof item?.key === "string" ? item.key :
      typeof item?.name === "string" ? item.name : "",
    label: String(item?.label || item?.name || item?.dataKey || item?.key || "").slice(0, 80)
  })).filter(item => item.dataKey);
  const series = candidateSeries.filter(item => chart.data.every(row =>
    Object.hasOwn(row, item.dataKey) && row[item.dataKey] !== null &&
    row[item.dataKey] !== "" && Number.isFinite(Number(row[item.dataKey]))
  ));
  if (!series.length || (chartType === "pie" && series.length !== 1)) return null;
  const keys = Object.keys(chart.data[0]);
  const xKey = (typeof chart.xKey === "string" && chart.data.every(row => Object.hasOwn(row, chart.xKey)))
    ? chart.xKey
    : keys.find(key => !series.some(item => item.dataKey === key) &&
        chart.data.every(row => typeof row[key] === "string" && row[key].length <= 120)) ||
      keys.find(key => !series.some(item => item.dataKey === key));
  if (chartType !== "pie" && !xKey) return null;
  if (chartType === "scatter" && !chart.data.every(row => Number.isFinite(Number(row[xKey])))) return null;
  return {
    chartType,
    title: String(chart.title || "Data visualization").slice(0, 120),
    xKey: xKey || "",
    xAxisLabel: String(chart.xAxisLabel || xKey || "").slice(0, 80),
    yAxisLabel: String(chart.yAxisLabel || series[0].label || series[0].dataKey).slice(0, 80),
    series,
    data: chart.data
  };
}

export function normalizeAstraChartBlocks(reply) {
  const text = String(reply || "");
  const fence = FENCE;
  const pattern = new RegExp("(^|\\n)(" + fence + "+)[ \\t]*(?:json|jsonc)?[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n\\2(?=\\r?\\n|$)", "gi");
  return text.replace(pattern, (match, prefix, openingFence, source) => {
    const chart = normalizeChartSpec(source);
    return chart ? prefix + openingFence + "astra-chart\\n" + JSON.stringify(chart) + "\\n" + openingFence : match;
  });
}

export function ensureNativeComparisonChart(reply,message) {
  const normalized = normalizeAstraChartBlocks(String(reply || "").trimEnd());
  const chart = buildFallbackComparisonChart(message, normalized);
  return chart ? normalized + "\n\n" + FENCE + "astra-chart\n" + JSON.stringify(chart) + "\n" + FENCE : normalized;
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

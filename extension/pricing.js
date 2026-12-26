// Standard USD rates, 2026-12-20. https://developers.openai.com/api/docs/pricing
// Audio rates are per minute. For token-billed models these are estimates.
const perMinute = {
    'gpt-transcribe': 0.0045, 'whisper-1': 0.006,
    'gpt-4o-transcribe': 0.006, 'gpt-4o-mini-transcribe': 0.003
};

// Input, output and cached input per million tokens.
const textRates = {
    'gpt-6.3-astra': [8, 40, 0.4],
    'gpt-6.2-sol': [2, 10, 0.1],
    'gpt-6.1-terra': [1, 5, 0.05],
    'gpt-6-luna': [0.1, 0.5, 0.01],
    'gpt-5.5': [5, 30, 0.5],
    'gpt-5.4': [2.5, 15, 0.25],
    'gpt-5.4-mini': [0.75, 4.5, 0.075],
    'gpt-5.4-nano': [0.2, 1.25, 0.02],
    'gpt-4.1-mini': [0.4, 1.6, 0.1]
};

export function estimateAudio({ model, usage, duration }, recordedSeconds) {
    const seconds = [usage?.seconds, duration, recordedSeconds].find(n => Number.isFinite(n) && n > 0);
    return seconds && perMinute[model] ? seconds * perMinute[model] / 60 : null;
}

export function estimateMinutes({ model, usage }) {
    const { input_tokens: input, output_tokens: output, input_tokens_details: details } = usage || {};
    const cached = details?.cached_tokens ?? 0;
    if (!textRates[model] || ![input, output, cached].every(n => Number.isSafeInteger(n) && n >= 0)
        || cached > input) return null;
    const [read, write, reuse] = textRates[model];
    const long = input > 272000 && !model.endsWith('-mini') && !model.endsWith('-nano');
    return (((input - cached) * read + cached * reuse) * (long ? 2 : 1)
        + output * write * (long ? 1.5 : 1)) / 1e6;
}

export function estimateMeeting(rows, response) {
    const audio = rows.length && rows.every(row => Number.isFinite(row.audioCost))
        ? rows.reduce((sum, row) => sum + row.audioCost, 0) : null;
    return { audio, minutes: estimateMinutes(response) };
}

export function addMinutesCost(cost, response) {
    const next = estimateMinutes(response);
    const minutes = Number.isFinite(cost?.minutes) && next !== null ? cost.minutes + next : null;
    return { audio: cost?.audio ?? null, minutes, runs: (cost?.runs ?? 1) + 1 };
}

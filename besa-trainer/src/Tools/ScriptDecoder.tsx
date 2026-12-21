//This function will decode a vtt script into something it can understand
import { WebVTTParser } from "webvtt-parser"
import { type CosScript, type Marker } from "./types"
import { Loading } from "../Components/SectionEditor/Edit"
import { useState } from "react"

export type Line = {
    start: number //contains starting time (from string converted into number seconds)
    end: number // contains ending time (from string converted into number seconds)
    text: string //contains actual line text.
}

const VTT_STAMP = String.raw`\d+(?::\d+){1,2}(?:[.,]\d+)?`
const TIMING_LINE = new RegExp(String.raw`^[ \t]*(${VTT_STAMP})[ \t]*-->[ \t]*(${VTT_STAMP})(?=\s|$)`, "gm")
const IMPLAUSIBLE_JUMP_SECONDS = 30 * 60
const MAX_OVERLAP_SECONDS = 5

//reads one loosely written timestamp. "04:36:180" is ambiguous - MM:SS:mmm with a colon typed for the dot, or
//HH:MM:SS - so it's only read as hours if that doesn't leap far past `near`, the time just before it in the script.
function parseStamp(stamp: string, near: number): number {
    const parts = stamp.replace(",", ".").split(":")
    const asWritten = parts.reduce((total, part) => total * 60 + Number(part), 0)
    if (parts.length < 3) {
        return asWritten
    }
    const [minutes, seconds, fraction] = parts
    const colonForDot = Number(minutes) * 60 + Number(`${seconds}.${fraction.split(".")[0]}`)
    return /^\d{3}$/.test(fraction) || asWritten - near > IMPLAUSIBLE_JUMP_SECONDS ? colonForDot : asWritten
}

//WebVTTParser silently drops any cue whose timestamp isn't exactly (HH:)MM:SS.mmm, but AI-generated and hand-edited
//scripts can have looser ones like "1:03.200" or "04:36:180" - so timing lines are rewritten to the strict format first.
function normalizeTimings(text: string): string {
    let near = 0
    const times = [...text.matchAll(TIMING_LINE)].map(([, startStamp, endStamp]) => {
        const start = parseStamp(startStamp, near)
        const end = parseStamp(endStamp, start)
        near = start
        return {start, end}
    })
    //a mistyped end (before its own start, or running well into the next line) stops where the next line starts
    times.forEach((time, i) => {
        const next = times[i + 1]?.start
        if (next !== undefined && next > time.start && (time.end <= time.start || time.end - next > MAX_OVERLAP_SECONDS)) {
            time.end = next
        }
    })
    let i = 0
    return text.replace(TIMING_LINE, () => {
        const {start, end} = times[i++]
        return `${formatVttTime(start)} --> ${formatVttTime(end)}`
    })
}

export function getVtt(text: string): Line[] {
    const parser = new WebVTTParser()
    const tree = parser.parse(normalizeTimings(text))

    return tree.cues.map((cue) => ({
        start: cue.startTime,
        end: cue.endTime,
        text: cue.text.trim(),
    }))
}

//finds the [lower, upper) marker times that bound the section currentTime is currently in.
//no markers at all, or no marker left after currentTime, results in an open (-Infinity/Infinity) bound.
export function getSectionBounds(sections: Marker[], currentTime: number): {lower: number, upper: number} {
    if (sections.length === 0) {
        return {lower: -Infinity, upper: Infinity}
    }

    const sortedSections = [...sections].sort((a, b) => a.markTime - b.markTime)
    const passedSections = sortedSections.filter(m => m.markTime <= currentTime)
    const nextSection = sortedSections.find(m => m.markTime > currentTime)

    return {
        lower: passedSections.length > 0 ? passedSections[passedSections.length - 1].markTime : -Infinity,
        upper: nextSection ? nextSection.markTime : Infinity
    }
}

//a marker's quiz covers what was just watched to reach it - from the previous marker (or the very start
//of the video, if there isn't one) up to this marker - not the section coming up next.
export function getPrecedingSectionBounds(sections: Marker[], section: Marker): {lower: number, upper: number} {
    const sortedSections = [...sections].sort((a, b) => a.markTime - b.markTime)
    const idx = sortedSections.findIndex(m => m.markTime === section.markTime)
    const previous = idx > 0 ? sortedSections[idx - 1] : undefined

    return {
        lower: previous ? previous.markTime : -Infinity,
        upper: section.markTime
    }
}

//since sentence timing doesn't line up with section markers, a line that straddles a boundary belongs to the
//section its midpoint falls in - so every line is in exactly one section. (A "most of its duration" rule used to be
//here, but a long line running across two or more markers had less than half its time in each, so it showed up in
//no section at all and those sections looked empty.)
export function isLineInSection(line: Line, lower: number, upper: number): boolean {
    const mid = (line.start + line.end) / 2
    return mid > lower && mid <= upper
}

//pads a VTT cue timestamp component - eg pad(4) -> "04", pad(4, 3) -> "004"
export function pad(n: number, len = 2): string {
    return Math.max(0, Math.floor(n)).toString().padStart(len, "0")
}

export function formatVttTime(totalSeconds: number): string {
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = Math.floor(totalSeconds % 60)
    const millis = Math.round((totalSeconds - Math.floor(totalSeconds)) * 1000)
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`
}

export function linesToVtt(lines: Line[]): string {
    const sorted = [...lines].sort((a, b) => a.start - b.start)
    return "WEBVTT\n\n" + sorted.map(l => `${formatVttTime(l.start)} --> ${formatVttTime(l.end)}\n${l.text}\n`).join("\n")
}

export function normalizeWord(word: string): string {
    return word.toLowerCase().replace(/[^\w]/g, "")
}

//word-level longest-common-subsequence between the new text and the original text - returns the matched
//[newIndex, originalIndex] pairs in order. Blank (punctuation-only) words never match.
export function alignWords(newWords: string[], originalWords: string[]): [number, number][] {
    const n = newWords.length
    const m = originalWords.length
    const dp: Uint16Array[] = Array.from({length: n + 1}, () => new Uint16Array(m + 1))
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = newWords[i] && newWords[i] === originalWords[j]
                ? dp[i + 1][j + 1] + 1
                : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
    }

    const pairs: [number, number][] = []
    let i = 0, j = 0
    while (i < n && j < m) {
        if (newWords[i] && newWords[i] === originalWords[j]) {
            pairs.push([i, j])
            i++
            j++
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            i++
        } else {
            j++
        }
    }
    return pairs
}

export const SENTENCE_END = /[.!?]["')\]]*$/
const CLAUSE_END = /[,;:]["')\]]*$/

//boundaries = [first, ...inner, end] token indices where each piece starts (end = one past the last token).
//Nudges each inner boundary up to `window` words to the nearest sentence end (else clause end), so a piece doesn't
//stop one word into the next sentence - never past its neighbouring boundaries. Mutates and returns boundaries.
export function snapBoundariesToSentences(tokens: string[], boundaries: number[], window = 3): number[] {
    for (let c = 1; c < boundaries.length - 1; c++) {
        const b = boundaries[c]
        if (b <= boundaries[0] || b >= boundaries[boundaries.length - 1] || SENTENCE_END.test(tokens[b - 1])) continue
        const lo = Math.max(boundaries[c - 1] + 1, b - window)
        const hi = Math.min(boundaries[c + 1] - 1, b + window)
        for (const pattern of [SENTENCE_END, CLAUSE_END]) {
            let best = -1
            for (let cand = lo; cand <= hi; cand++) {
                if (cand > 0 && pattern.test(tokens[cand - 1]) && (best === -1 || Math.abs(cand - b) < Math.abs(best - b))) {
                    best = cand
                }
            }
            if (best !== -1) {
                boundaries[c] = best
                break
            }
        }
    }
    return boundaries
}

//splits newly-typed (or transcribed) section text back across the section's ORIGINAL cues, so every cue keeps
//its exact start/end time and the text is paced the way the video actually is:
//  1. the new words are aligned to the original words (LCS), so wherever the trainee kept the original wording,
//     that word lands in the same cue it was in before.
//  2. words in between those anchors (rewording, additions) are placed by linear interpolation between the
//     surrounding anchors, so they follow the local pace of the original speech.
//  3. each cue boundary is then nudged a couple of words to the nearest sentence (or clause) end, so a cue
//     doesn't end one word into the next sentence.
//A cue that ends up with no words is folded into its neighbour's time span instead of leaving a gap.
function retimeToOriginalCues(originalLines: Line[], newText: string): Line[] {
    const cues = [...originalLines].sort((a, b) => a.start - b.start)
    const tokens = newText.split(/\s+/).filter(Boolean)
    if (tokens.length === 0 || cues.length === 0) {
        return cues //nothing to place - keep the section as it was rather than blanking it
    }
    if (cues.length === 1) {
        return [{...cues[0], text: tokens.join(" ")}]
    }

    const originalWords: string[] = []
    const cueOfWord: number[] = []
    cues.forEach((cue, c) => {
        cue.text.split(/\s+/).filter(Boolean).forEach(w => {
            originalWords.push(normalizeWord(w))
            cueOfWord.push(c)
        })
    })

    //no words to align against - fall back to splitting by each cue's share of the section's duration.
    const totalDuration = cues[cues.length - 1].end - cues[0].start
    let positions: number[]
    let positionToCue: (pos: number) => number
    if (originalWords.length === 0) {
        const cumulative = cues.map(c => (c.end - cues[0].start) / (totalDuration || 1))
        positions = tokens.map((_, i) => (i + 0.5) / tokens.length)
        positionToCue = pos => Math.max(0, cumulative.findIndex(edge => pos <= edge))
    } else {
        const newWords = tokens.map(normalizeWord)
        //virtual anchors at both ends, so text before the first / after the last match is interpolated too.
        const anchors: [number, number][] = [[-1, -1], ...alignWords(newWords, originalWords), [tokens.length, originalWords.length]]
        positions = new Array(tokens.length)
        for (let a = 0; a < anchors.length - 1; a++) {
            const [ni, oi] = anchors[a]
            const [nj, oj] = anchors[a + 1]
            for (let k = ni + 1; k < nj; k++) {
                positions[k] = oi + ((k - ni) / (nj - ni)) * (oj - oi)
            }
            if (a > 0) {
                positions[ni] = oi
            }
        }
        positionToCue = pos => cueOfWord[Math.min(originalWords.length - 1, Math.max(0, Math.round(pos)))]
    }

    //boundaries[c] = index of the first token belonging to cue c (monotonic, since positions are).
    const assigned = positions.map(positionToCue)
    const boundaries: number[] = [0]
    for (let c = 1; c < cues.length; c++) {
        let b = assigned.findIndex(cue => cue >= c)
        if (b === -1) b = tokens.length
        boundaries.push(Math.max(b, boundaries[c - 1]))
    }
    boundaries.push(tokens.length)

    snapBoundariesToSentences(tokens, boundaries)

    const result: Line[] = []
    let pendingStart: number | null = null //start time of empty cue(s) waiting to be absorbed by the next filled cue
    cues.forEach((cue, c) => {
        const text = tokens.slice(boundaries[c], boundaries[c + 1]).join(" ")
        if (!text) {
            if (result.length > 0) {
                result[result.length - 1].end = cue.end
            } else if (pendingStart === null) {
                pendingStart = cue.start
            }
            return
        }
        result.push({start: pendingStart ?? cue.start, end: cue.end, text})
        pendingStart = null
    })
    return result
}

//replaces every cue within the given section with the retyped text, split back across that section's original
//cues (same start/end times as before - see retimeToOriginalCues) - and leaves every other section's cues untouched.
export function buildUpdatedScript(fullVttText: string, sections: Marker[], section: Marker, newSectionText: string): string {
    const lines = getVtt(fullVttText)
    const {lower, upper} = getPrecedingSectionBounds(sections, section)
    const sectionLines = lines.filter(l => isLineInSection(l, lower, upper))
    const outsideLines = lines.filter(l => !isLineInSection(l, lower, upper))

    if (sectionLines.length === 0) {
        return fullVttText
    }

    const newLines = retimeToOriginalCues(sectionLines, newSectionText)
    return linesToVtt([...outsideLines, ...newLines])
}

//groups a script's cues by floor section (in marker order), for a plain read-through view - each group's
//lines are whatever led up to that marker, same "majority overlap" boundary used everywhere else here.
//Anything after the last marker goes in a final group of its own, so the whole script is always shown.
//No markers at all just returns the whole script as one unlabeled group.
export function groupScriptBySections(fullVttText: string, sections: Marker[]): {title: string, lines: Line[]}[] {
    const lines = getVtt(fullVttText)
    if (sections.length === 0) {
        return lines.length > 0 ? [{title: "Full Script", lines}] : []
    }

    const sorted = [...sections].sort((a, b) => a.markTime - b.markTime)
    const groups = sorted.map(marker => {
        const {lower, upper} = getPrecedingSectionBounds(sorted, marker)
        return {title: marker.markerName, lines: lines.filter(l => isLineInSection(l, lower, upper))}
    })
    const lastMarkTime = sorted[sorted.length - 1].markTime
    groups.push({title: "Rest of the Script", lines: lines.filter(l => isLineInSection(l, lastMarkTime, Infinity))})
    return groups.filter(group => group.lines.length > 0)
}

function normalizeWords(text: string): string[] {
    return text.toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(Boolean)
}

//longest-common-subsequence of words against the script text, as a percentage of the script's word count -
//out-of-order or missing words are penalized, but the exact phrasing/punctuation doesn't need to match.
export function computeMatchScore(userAnswer: string, correct: string): number {
    const correctWords = normalizeWords(correct)
    const userWords = normalizeWords(userAnswer)

    if (correctWords.length === 0) {
        return 100
    }

    const dp: number[][] = Array.from({length: userWords.length + 1}, () => new Array(correctWords.length + 1).fill(0))
    for (let i = 1; i <= userWords.length; i++) {
        for (let j = 1; j <= correctWords.length; j++) {
            dp[i][j] = userWords[i - 1] === correctWords[j - 1]
                ? dp[i - 1][j - 1] + 1
                : Math.max(dp[i - 1][j], dp[i][j - 1])
        }
    }

    return Math.round((dp[userWords.length][correctWords.length] / correctWords.length) * 100)
}

//normalized equality just to give a rough auto-check hint - the actual grading is the user's own Hard/Good/Easy call.
function editDistance(a: string, b: string): number {
    const matrix = Array.from({ length: a.length + 1 }, () => 
        Array(b.length + 1).fill(0)
    );

    for (let i = 0; i <= a.length; i++) matrix[i][0] = i;
    for (let j = 0; j <= b.length; j++) matrix[0][j] = j;

    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        matrix[i][j] = Math.min(
            matrix[i - 1][j] + 1,      // deletion
            matrix[i][j - 1] + 1,      // insertion
            matrix[i - 1][j - 1] + cost // substitution
        );
        }
    }
    return matrix[a.length][b.length];
}

export function isCloseMatch(userAnswer: string, correct: string): boolean {
    console.log(userAnswer, correct)
    const normalize = (s: string) => 
        s.trim()
        .toLowerCase()
        .replace(/[^\w\s]/g, "")
        .replace(/\s+/g, " ");

    const cleanUser = normalize(userAnswer);
    const cleanCorrect = normalize(correct);

    if (!cleanUser) return false;

    // Allow 1 typo for short answers (<= 5 chars), 2 for medium, 3+ for long ones
    const maxAllowedDistance = Math.floor(cleanCorrect.length / 4) + 1;
    const distance = editDistance(cleanUser, cleanCorrect);

    return distance <= maxAllowedDistance;
}

export const BLANK_PLACEHOLDER = "_____"

//finds each blank's character range within the filled sentence, in left-to-right order, by using the
//literal (non-blanked) text segments in the blanked version as anchors between the blanks. Supports any
//number of blanks per sentence (a single blank is just the n=1 case).
export function locateBlankRanges(filling: {vttSectionSentenceBlank: string, vttSectionSentenceFilled: string}): {start: number, end: number}[] | null {
    const segments = filling.vttSectionSentenceBlank.split(BLANK_PLACEHOLDER)
    const filled = filling.vttSectionSentenceFilled

    if (segments.length === 1 || !filled.startsWith(segments[0])) {
        return null
    }

    const ranges: {start: number, end: number}[] = []
    let pos = segments[0].length
    for (let i = 1; i < segments.length; i++) {
        const seg = segments[i]
        const isLast = i === segments.length - 1
        const idx = (isLast && seg === "") ? filled.length : filled.indexOf(seg, pos)
        if (idx === -1 || idx < pos) {
            return null
        }
        ranges.push({start: pos, end: idx})
        pos = idx + seg.length
    }
    return ranges
}

//splits a filling into the literal text segments around its blanks (parts.length === answers.length + 1)
//plus the correct answer text for each blank, in order - used to render one input per blank inline.
export function getFillingBlanks(filling: {vttSectionSentenceBlank: string, vttSectionSentenceFilled: string}): {parts: string[], answers: string[]} {
    const parts = filling.vttSectionSentenceBlank.split(BLANK_PLACEHOLDER)
    const ranges = locateBlankRanges(filling)
    const answers = ranges ? ranges.map(r => filling.vttSectionSentenceFilled.slice(r.start, r.end)) : parts.slice(1).map(() => "")
    return {parts, answers}
}

//marks the part(s) of the full sentence that were blanked out.
export function renderCorrectAnswer(filling: {vttSectionSentenceBlank: string, vttSectionSentenceFilled: string}) {
    const filled = filling.vttSectionSentenceFilled
    const ranges = locateBlankRanges(filling)

    if (!ranges || ranges.length === 0) {
        return filled
    }

    const nodes: React.ReactNode[] = []
    let cursor = 0
    ranges.forEach((r, i) => {
        nodes.push(filled.slice(cursor, r.start))
        nodes.push(<mark key={i} className="bg-amber-400/70 text-black rounded px-0.5">{filled.slice(r.start, r.end)}</mark>)
        cursor = r.end
    })
    nodes.push(filled.slice(cursor))

    return <>{nodes}</>
}

//shared grading footer - reused by every practice type once an answer has been submitted.
export function GradingControls({onTryAgain, onConfidence, canExit, onExit}: {
    onTryAgain: () => void,
    onConfidence: (confidence: number) => void,
    canExit: boolean,
    onExit: () => void
}) {
    return (
        <div>
            <p className="text-be-light-gray text-center font-medium">How did you feel about answering these questions? Choose one to move on!</p>
            <div className="flex justify-center gap-4 mt-4 w-full">
                <button onClick={() => onConfidence(0)} className="p-2.5 px-6 w-3/12 rounded-full bg-red-700 hover:bg-red-800 text-white font-bold transition-colors">Hard</button>
                <button onClick={() => onConfidence(1)} className="p-2.5 px-6 w-3/12 rounded-full bg-be-yellow hover:bg-amber-400 text-black font-bold transition-colors">Good</button>
                <button onClick={() => onConfidence(2)} className="p-2.5 px-6 w-3/12 rounded-full bg-green-700 hover:bg-green-800 text-white font-bold transition-colors">Easy</button>
            </div>
            <div className="flex justify-center mt-4">
                <button onClick={onTryAgain} className="p-2.5 px-6 rounded-full border-2 border-be-light-gray hover:bg-be-navy font-bold transition-colors">Try Again</button>
            </div>
            {canExit &&
                <div className="flex justify-center mt-4">
                    <button onClick={onExit} className="p-2.5 px-6 rounded-full border-2 border-be-light-gray hover:bg-be-navy font-bold transition-colors">Exit</button>
                </div>
            }
        </div>
    )
}

//shared results view once an answer (typed or transcribed) has been submitted - the score, the
//side-by-side comparison, "Prefer This Answer" ("Set as Script"), and the grading footer. Used by both Text and Microphone practice.
export function AnswerReview({answer, correctText, section, sections, scriptText, customBaseScriptText, cosScript: _cosScript, onScriptUpdated, onTryAgain, onConfidence, canExit, onExit}: {
    answer: string,
    correctText: string,
    section: Marker,
    sections: Marker[],
    scriptText: string,
    customBaseScriptText?: string,
    cosScript: CosScript | null,
    onScriptUpdated: (newScriptText: string) => Promise<void> | void,
    onTryAgain: () => void,
    onConfidence: (confidence: number) => void,
    canExit: boolean,
    onExit: () => void
}) {
    const [settingScript, setSettingScript] = useState(false)
    const [scriptSet, setScriptSet] = useState(false)
    
    const score = computeMatchScore(answer, correctText)

    async function handleSetAsScript() {
        setSettingScript(true)
        try { 
            const baseText = customBaseScriptText || scriptText
            const newScriptText = buildUpdatedScript(baseText, sections, section, answer)
            await onScriptUpdated(newScriptText)
            setScriptSet(true)
        } catch (e) {
            console.error(e)
        } finally {
            setSettingScript(false)
        }
    }

    function handleTryAgain() {
        setScriptSet(false)
        onTryAgain()
    }

    return (
        <div>
            <div className="flex justify-between items-start mb-5 gap-3">
                <div className="relative group inline-block">
                    <button onClick={handleSetAsScript} disabled={settingScript || scriptSet}
                        className={"text-sm px-4 py-2 rounded-full border-2 font-bold shrink-0 transition-colors " + (scriptSet ? "border-green-500 text-green-400 cursor-default" : "border-be-orange text-be-orange hover:bg-be-orange hover:text-black")}>
                        {scriptSet ? "Saved to Custom Script" : "Prefer This Answer"}
                    </button>
                    <div className="absolute left-0 top-full mt-2 w-72 p-4 rounded-lg bg-be-navy-darker border border-be-orange text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-50 shadow-xl">
                        Saves what you just answered into your Custom Script for this section.
                        <span className="block mt-1 text-be-yellow font-semibold">Tip:</span>
                        Use the Default / Custom Script slider at the top right of the script panel to switch between scripts or delete your custom script.
                    </div>
                </div>
                <div className="text-right shrink-0">
                    <span className="text-2xl font-bold text-be-yellow">{score}%</span>
                    <span className="block text-xs text-be-light-gray">Match Score</span>
                </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <h4 className="text-sm font-bold text-be-light-gray mb-2 text-center">Your Answer</h4>
                    <p className="p-3 rounded-lg bg-be-navy-dark border border-be-light-gray/20 whitespace-pre-wrap">{answer || <span className="text-be-light-gray italic">No answer</span>}</p>
                </div>
                <div>
                    <h4 className="text-sm font-bold text-be-light-gray mb-2 text-center">Script</h4>
                    <p className="p-3 rounded-lg bg-be-navy-dark border border-be-light-gray/20 whitespace-pre-wrap">{correctText}</p>
                </div>
            </div>
            <div className="mt-5">
                <GradingControls onTryAgain={handleTryAgain} onConfidence={onConfidence} canExit={canExit} onExit={onExit}/>
            </div>
            {settingScript && <Loading text="Updating custom script..."/>}
        </div>
    )
}
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type JSX } from "react"
import { Link } from "react-router-dom"
import { FaCamera, FaCloudUploadAlt, FaImage, FaPaste } from "react-icons/fa"
import { MoonLoader } from "react-spinners"
import { Screenshot } from "./GradeBadge"
import { getScreenshotTargets, uploadScreenshot, type ScreenshotTarget } from "../Tools/Fetch"

const MAX_SIDE = 2000 //plenty to read a CAD timeline, and keeps a phone photo under the backend's size limit
const NOTE_MAX_LENGTH = 200 //same cap as the backend's SCREENSHOT_NOTE_MAX_LENGTH
const PICK_BUTTON = "flex-1 min-h-12 px-4 py-3 rounded-full font-bold disabled:opacity-40 items-center justify-center gap-2 transition-colors"
const CAN_READ_CLIPBOARD = typeof navigator !== "undefined" && !!navigator.clipboard?.read //missing on older browsers and plain http

async function shrinkImage(file: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Couldn't read that image.")), "image/jpeg", 0.85)
    })
}

function timeOf(iso: string): string {
    return new Date(iso).toLocaleString(undefined, {weekday: "short", hour: "numeric", minute: "2-digit"})
}

//top of the BESA home page: the picture behind old-vs-new grading gets sent from their own device, then they clock out
//at the kiosk. A picture can be taken or picked on a phone, or picked, pasted or dropped on a computer. It's only previewed
//at first - Submit sends it together with the note.
//A project shares one picture between everyone on it. One with none yet needs an old picture first, then a new one.
export default function ScreenshotCard(): JSX.Element | null {
    const [targets, setTargets] = useState<ScreenshotTarget[] | null>(null)
    const [chosen, setChosen] = useState(0)
    const [note, setNote] = useState("")
    const [picture, setPicture] = useState<{blob: Blob, url: string} | null>(null)
    const [preparing, setPreparing] = useState(false)
    const [sending, setSending] = useState(false)
    const [dragging, setDragging] = useState(false)
    const [message, setMessage] = useState<{text: string, error: boolean} | null>(null)
    const fileRef = useRef<HTMLInputElement>(null)
    const cameraRef = useRef<HTMLInputElement>(null)
    const sendingRef = useRef(false) //state updates too late to stop a second press right after the first

    function refresh() {
        getScreenshotTargets().then(result => { if (result.success) setTargets(result.targets) })
    }

    useEffect(refresh, [])

    //frees the old preview whenever it's replaced, sent or left behind
    useEffect(() => {
        if (picture) return () => URL.revokeObjectURL(picture.url)
    }, [picture])

    if (!targets || targets.length === 0) return null
    const target = targets[Math.min(chosen, targets.length - 1)]
    const role = target.latestId ? "new" : "old"
    const busy = preparing || sending

    //shrinking up front means an unreadable file is caught now, not after they press Submit
    async function choosePicture(file: Blob) {
        setPreparing(true)
        setMessage(null)
        try {
            const blob = await shrinkImage(file)
            setPicture({blob, url: URL.createObjectURL(blob)})
        } catch {
            setMessage({text: "Couldn't read that image. Try a JPEG or PNG.", error: true})
        }
        setPreparing(false)
        //so picking the same file again still counts as a change
        if (fileRef.current) fileRef.current.value = ""
        if (cameraRef.current) cameraRef.current.value = ""
    }

    async function handleSubmit(e: FormEvent) {
        e.preventDefault()
        if (busy || sendingRef.current) return
        if (!picture) {
            setMessage({text: "Add a picture first, then submit.", error: true})
            return
        }
        sendingRef.current = true
        setSending(true)
        setMessage(null)
        try {
            const result = await uploadScreenshot(target.projectId, target.measureId, picture.blob, role === "new" ? note : "", role)
            if (result.success) {
                setMessage({text: role === "new" ? "Sent! You can clock out at the kiosk whenever you're done." : "Got the old picture. Now send the new one.", error: false})
                setNote("")
                setPicture(null)
                refresh()
            } else {
                setMessage({text: result.detail, error: true})
            }
        } catch {
            setMessage({text: "Couldn't send that picture. Please try again.", error: true})
        }
        sendingRef.current = false
        setSending(false)
    }

    //the button - unlike Ctrl+V, this has to ask the browser for permission to look at the clipboard
    async function handlePasteButton() {
        setMessage(null)
        try {
            for (const item of await navigator.clipboard.read()) {
                const type = item.types.find(t => t.startsWith("image/"))
                if (type) {
                    await choosePicture(await item.getType(type))
                    return
                }
            }
            setMessage({text: "There's no picture on your clipboard. Copy one, then try again.", error: true})
        } catch {
            setMessage({text: "Your browser didn't allow pasting. Allow clipboard access, or choose the picture instead.", error: true})
        }
    }

    function handlePaste(e: ClipboardEvent) {
        const image = [...e.clipboardData.files].find(f => f.type.startsWith("image/"))
        if (!image || busy) return
        e.preventDefault()
        void choosePicture(image)
    }

    //the whole card takes drops, so a near miss doesn't make the browser open the picture instead
    function handleDragOver(e: DragEvent) {
        if (!e.dataTransfer.types.includes("Files")) return
        e.preventDefault()
        setDragging(true)
    }

    function handleDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    }

    function handleDrop(e: DragEvent) {
        setDragging(false)
        if (!e.dataTransfer.types.includes("Files")) return
        e.preventDefault()
        if (busy) return
        const image = [...e.dataTransfer.files].find(f => f.type.startsWith("image/"))
        if (image) void choosePicture(image)
        else setMessage({text: "That isn't a picture. Try a JPEG or PNG.", error: true})
    }

    return (
        <section onPaste={handlePaste} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
            aria-labelledby="screenshot-title" className="rounded-2xl bg-be-navy border-l-4 border-be-orange p-4 sm:p-5 mb-6 shadow-md">
            <div className="flex flex-col lg:flex-row gap-5">
                <form onSubmit={handleSubmit} className="flex-1 min-w-0">
                    <h2 id="screenshot-title" className="text-xl font-bold tracking-wide">Send a Progress Picture</h2>
                    <p className="text-sm text-be-light-gray">
                        {role === "old" ?
                            `${target.projectName} has no pictures yet. First send one of how it looked before you started, then one of where it is now.` :
                            "Finished for now? Take a photo or screenshot of your latest work (for Fusion 360, include the design history at the bottom), submit it here, then clock out at the kiosk."
                        }
                    </p>
                    <div className="flex flex-wrap gap-2 mt-3">
                        {targets.map((t, i) => (
                            <button key={t.projectId + t.measureId} type="button" onClick={() => setChosen(i)} disabled={sending} aria-pressed={t === target}
                                className={"px-3 py-2 rounded-full text-sm font-bold transition-colors " +
                                    (t === target ? "bg-be-orange text-black" : "bg-be-navy-darker text-white hover:bg-be-navy-dark")}>
                                {t.projectName}
                            </button>
                        ))}
                    </div>

                    <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" disabled={busy} aria-label="Take a photo"
                        onChange={(e) => { const file = e.target.files?.[0]; if (file) void choosePicture(file) }}/>
                    <input ref={fileRef} type="file" accept="image/*" className="hidden" disabled={busy} aria-label="Choose a picture"
                        onChange={(e) => { const file = e.target.files?.[0]; if (file) void choosePicture(file) }}/>

                    {picture ?
                        <div className={"mt-4 p-3 rounded-xl border-2 bg-be-navy-darker " + (dragging ? "border-be-orange" : "border-transparent")}>
                            <img src={picture.url} alt={`The ${role} picture you're about to submit`} className="w-full max-h-72 object-contain rounded-lg"/>
                            <div className="flex items-center justify-between gap-3 mt-2">
                                <p className="text-sm text-be-light-gray min-w-0 break-words">{role === "old" ? "Old" : "New"} picture for {target.projectName}, not sent yet</p>
                                <button type="button" onClick={() => setPicture(null)} disabled={busy}
                                    className="shrink-0 min-h-11 px-3 text-sm font-bold text-red-300 hover:text-red-200 disabled:opacity-40">Remove</button>
                            </div>
                        </div>
                        :
                        //phones can't drag files in, so they only get the buttons
                        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}
                            className={"w-full mt-4 py-8 px-4 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 transition-colors [@media(pointer:coarse)]:hidden " +
                                (dragging ? "border-be-orange bg-be-navy-dark" : "border-be-light-gray/40 bg-be-navy-darker hover:border-be-orange")}>
                            <FaCloudUploadAlt className="text-3xl text-be-orange" aria-hidden/>
                            <span className="font-bold">{dragging ? "Drop it here" : "Drag and drop a picture here"}</span>
                            <span className="text-xs text-be-light-gray">or click to browse</span>
                        </button>
                    }

                    <div className="flex flex-col sm:flex-row gap-2 mt-3">
                        <button type="button" onClick={() => cameraRef.current?.click()} disabled={busy}
                            className={"hidden [@media(pointer:coarse)]:flex " + PICK_BUTTON + " bg-be-navy-darker hover:bg-be-navy-dark text-white"}>
                            <FaCamera aria-hidden/> Take Photo
                        </button>
                        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}
                            className={"flex " + PICK_BUTTON + " bg-be-navy-darker hover:bg-be-navy-dark text-white"}>
                            <FaImage aria-hidden/> Choose {role === "old" ? "Old" : "New"} Picture
                        </button>
                        {CAN_READ_CLIPBOARD &&
                            <button type="button" onClick={handlePasteButton} disabled={busy}
                                className={"flex " + PICK_BUTTON + " bg-be-navy-darker hover:bg-be-navy-dark text-white"}>
                                <FaPaste aria-hidden/> Paste from Clipboard
                            </button>
                        }
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2 mt-3">
                        {role === "new" &&
                            //16px on phones, because iOS zooms the whole page in on anything smaller
                            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX_LENGTH} disabled={sending} aria-label="Note about this picture"
                                placeholder="What are you working on? (optional)"
                                className="w-full sm:flex-1 min-w-0 min-h-12 p-2 px-3 rounded-lg bg-be-navy-darker text-white border border-be-light-gray/30 text-base sm:text-sm"/>
                        }
                        <button type="submit" disabled={busy || !picture}
                            className="w-full sm:w-auto min-h-12 px-8 py-3 rounded-full font-bold flex items-center justify-center gap-2 bg-be-orange hover:bg-be-orange-dark text-black disabled:opacity-40 transition-colors">
                            {busy && <MoonLoader color="black" size={16}/>}
                            {sending ? "Sending..." : preparing ? "Loading..." : "Submit"}
                        </button>
                    </div>
                    <p role="status" className={"text-sm " + (message ? "mt-3 " + (message.error ? "text-red-400" : "text-green-400") : "")}>{message?.text}</p>
                </form>

                {target.latestId &&
                    <div className="lg:w-56 shrink-0 flex flex-col gap-2">
                        <div className="flex">
                            <Screenshot key={target.latestId} id={target.latestId} label={target.sentThisVisit ? "Latest, counts for this visit" : "Old"}/>
                        </div>
                        {target.latestAt && <p className="text-xs text-be-light-gray text-center">Latest sent {timeOf(target.latestAt)}</p>}
                    </div>
                }
            </div>
        </section>
    )
}

//the other thing members go to themselves rather than through the kiosk
export function SlugworksLink(): JSX.Element {
    return (
        <Link to="/slugworks" className="block rounded-2xl bg-be-navy hover:bg-be-navy-dark p-4 sm:p-5 mb-6 shadow-md transition-colors">
            <h2 className="text-xl font-bold tracking-wide">Slugworks Course</h2>
            <p className="text-sm text-be-light-gray">Check off what you've finished and get certified on the machines.</p>
        </Link>
    )
}

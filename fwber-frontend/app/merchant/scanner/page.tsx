'use client'

/**
 * Merchant POS — Camera QR Scanner
 *
 * WHY: Bartenders and box-office staff need to redeem DigitalReceipt QR codes
 * in <300ms without typing. Complements manual `FWB-...` code entry on
 * /merchant/dashboard with `BarcodeDetector` / `getUserMedia` camera scanning.
 *
 * DESIGN:
 * - Uses the native `BarcodeDetector` API where available (Chrome/Edge/Android)
 *   for zero-dependency QR decoding with hardware acceleration.
 * - Falls back to manual code entry when BarcodeDetector is unavailable
 *   (Firefox, Safari, or denied camera permission).
 * - Camera stream is stopped on unmount and on successful scan to avoid
 *   burning battery while staff look at the result.
 * - Scans are rate-limited client-side (1 per 2s) to prevent rapid-fire
 *   duplicate redemptions from the continuous detection loop.
 *
 * SAFETY: All calls go through the authenticated `/api/merchant-portal/inventory/redeem`
 * endpoint which validates merchant ownership server-side. No destructive
 * operations — redemption is idempotent (already-redeemed codes return 409).
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import ProtectedRoute from '@/components/ProtectedRoute'
import AppHeader from '@/components/AppHeader'
import { useAuth } from '@/lib/auth-context'
import {
  Camera, CameraOff, ScanLine, Keyboard,
  CheckCircle2, XCircle, AlertCircle, ArrowLeft, Zap
} from 'lucide-react'
import Link from 'next/link'
import { useToast } from '@/components/ui/use-toast'

interface RedeemResult {
  success: boolean
  message: string
  item?: { name: string; description?: string }
  redeemed?: boolean
}

export default function MerchantScannerPage() {
  const { token } = useAuth()
  const { toast } = useToast()
  const [mode, setMode] = useState<'camera' | 'manual'>('camera')
  const [scanning, setScanning] = useState(false)
  const [manualCode, setManualCode] = useState('')
  const [result, setResult] = useState<RedeemResult | null>(null)
  const [processing, setProcessing] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [barcodeSupported, setBarcodeSupported] = useState<boolean | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const detectorRef = useRef<any>(null)
  const rafRef = useRef<number>(0)
  const lastScanRef = useRef<number>(0)

  // Detect BarcodeDetector support on mount
  useEffect(() => {
    setBarcodeSupported(typeof window !== 'undefined' && 'BarcodeDetector' in window)
  }, [])

  /**
   * Redeem a scanned or typed code against the merchant API.
   * Rate-limited to one call per 2s to prevent rapid-fire duplicates
   * from the continuous camera detection loop.
   */
  const redeemCode = useCallback(async (code: string) => {
    const now = Date.now()
    if (now - lastScanRef.current < 2000) return
    lastScanRef.current = now

    if (!token || !code.trim()) return
    setProcessing(true)
    setResult(null)

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL || 'https://api.fwber.online'}/api/merchant-portal/inventory/redeem`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ code: code.trim() }),
        }
      )
      const data = await res.json()

      if (res.ok && data.success) {
        setResult({ success: true, message: data.message || 'Redeemed!', item: data.item, redeemed: true })
        toast({ title: 'Redeemed', description: data.item?.name || 'Item redeemed successfully' })
        // Stop camera after success to avoid re-scanning the same code
        stopCamera()
      } else {
        const msg = data.message || `Error ${res.status}`
        setResult({ success: false, message: msg })
        toast({ title: 'Redemption failed', description: msg, variant: 'destructive' })
      }
    } catch (err: any) {
      setResult({ success: false, message: err.message || 'Network error' })
      toast({ title: 'Error', description: 'Network error — check connection', variant: 'destructive' })
    } finally {
      setProcessing(false)
    }
  }, [token, toast])

  /**
   * Start camera scanning loop.
   * Uses BarcodeDetector when available; otherwise shows the manual fallback.
   */
  const startCamera = useCallback(async () => {
    if (!barcodeSupported) {
      setMode('manual')
      setCameraError('Camera QR scanning is not supported in this browser. Use manual entry instead.')
      return
    }

    try {
      setCameraError(null)
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      })
      streamRef.current = stream

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }

      // Create detector instance (reused across frames for performance)
      if (!detectorRef.current) {
        detectorRef.current = new (window as any).BarcodeDetector({
          formats: ['qr_code', 'code_128', 'code_39', 'ean_13'],
        })
      }

      setScanning(true)

      // Detection loop — runs at requestAnimationFrame rate (~60fps)
      // but only processes results when the rate limiter allows
      const detect = async () => {
        if (!streamRef.current || !videoRef.current || !detectorRef.current) return
        try {
          const codes = await detectorRef.current.detect(videoRef.current)
          if (codes && codes.length > 0) {
            const rawValue = codes[0].rawValue?.trim()
            if (rawValue) {
              // Accept both `FWB-XXXX-YYYY` codes and raw numeric IDs
              redeemCode(rawValue)
            }
          }
        } catch {
          // Detection errors on individual frames are normal (motion blur, etc.)
          // — just keep scanning
        }
        rafRef.current = requestAnimationFrame(detect)
      }
      rafRef.current = requestAnimationFrame(detect)
    } catch (err: any) {
      setCameraError(
        err.name === 'NotAllowedError'
          ? 'Camera permission denied. Grant camera access or use manual entry.'
          : `Camera error: ${err.message}`
      )
      setScanning(false)
      setMode('manual')
    }
  }, [barcodeSupported, redeemCode])

  /** Stop camera stream and detection loop — called on unmount, on success, or on toggle. */
  const stopCamera = useCallback(() => {
    setScanning(false)
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  // Cleanup camera on unmount
  useEffect(() => {
    return () => {
      stopCamera()
    }
  }, [stopCamera])

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background">
        <AppHeader title="QR Scanner" />

        <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
          {/* Header */}
          <div className="flex items-center gap-3">
            <Link href="/merchant/dashboard" className="p-2 rounded-full hover:bg-muted transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold">QR Code Scanner</h1>
              <p className="text-sm text-muted-foreground">Scan customer DigitalReceipt QR codes to redeem instantly</p>
            </div>
          </div>

          {/* Mode Toggle */}
          <div className="flex gap-2">
            <button
              onClick={() => { stopCamera(); setMode('camera'); }}
              disabled={!barcodeSupported}
              className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-medium transition-colors ${
                mode === 'camera'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              } ${!barcodeSupported ? 'opacity-50 cursor-not-allowed' : ''}`}
              title={barcodeSupported === false ? 'Camera QR scanning is not supported in this browser' : 'Scan QR codes using the camera'}
            >
              <Camera className="w-5 h-5" />
              Camera Scan
            </button>
            <button
              onClick={() => { stopCamera(); setMode('manual'); }}
              className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-medium transition-colors ${
                mode === 'manual'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
              title="Type the redemption code manually"
            >
              <Keyboard className="w-5 h-5" />
              Manual Entry
            </button>
          </div>

          {/* Camera Mode */}
          {mode === 'camera' && (
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3]">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              {/* Scanning overlay — animated scan line */}
              {scanning && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="relative w-64 h-64 border-2 border-white/40 rounded-xl">
                    <div className="absolute inset-x-0 top-0 h-0.5 bg-cyan-400 shadow-lg shadow-cyan-400/50 animate-pulse" />
                    <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-white rounded-tl-xl" />
                    <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-white rounded-tr-xl" />
                    <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-white rounded-bl-xl" />
                    <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-white rounded-br-xl" />
                  </div>
                </div>
              )}

              {/* Status overlay */}
              {!scanning && !cameraError && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                  <button
                    onClick={startCamera}
                    className="flex items-center gap-2 px-6 py-3 bg-white text-black rounded-xl font-semibold hover:bg-white/90 transition-colors"
                  >
                    <Camera className="w-5 h-5" />
                    Start Scanner
                  </button>
                </div>
              )}

              {/* Error overlay */}
              {cameraError && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6">
                  <div className="text-center space-y-3">
                    <AlertCircle className="w-10 h-10 text-yellow-400 mx-auto" />
                    <p className="text-white text-sm">{cameraError}</p>
                    <button
                      onClick={() => setMode('manual')}
                      className="px-4 py-2 bg-white text-black rounded-lg font-medium"
                    >
                      Switch to Manual Entry
                    </button>
                  </div>
                </div>
              )}

              {/* Stop button */}
              {scanning && (
                <button
                  onClick={stopCamera}
                  className="absolute bottom-4 right-4 flex items-center gap-2 px-4 py-2 bg-red-500 text-white rounded-xl font-medium"
                >
                  <CameraOff className="w-4 h-4" />
                  Stop
                </button>
              )}
            </div>
          )}

          {/* Manual Mode */}
          {mode === 'manual' && (
            <div className="bg-card rounded-2xl border p-6 space-y-4">
              <label className="block text-sm font-medium">
                Redemption Code
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="FWB-XXXX-YYYY"
                  className="mt-2 w-full px-4 py-3 rounded-xl border bg-background text-lg font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-primary"
                  onKeyDown={(e) => e.key === 'Enter' && manualCode.trim() && redeemCode(manualCode)}
                  title="Enter the FWB-XXXX-YYYY code from the customer's DigitalReceipt, or their numeric redemption ID"
                />
              </label>
              <button
                onClick={() => manualCode.trim() && redeemCode(manualCode)}
                disabled={!manualCode.trim() || processing}
                className="w-full px-4 py-3 bg-primary text-primary-foreground rounded-xl font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {processing ? (
                  <>
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <ScanLine className="w-5 h-5" />
                    Redeem Code
                  </>
                )}
              </button>
            </div>
          )}

          {/* Result Card */}
          {result && (
            <div
              className={`rounded-2xl border p-6 ${
                result.success
                  ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800'
                  : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800'
              }`}
            >
              <div className="flex items-start gap-3">
                {result.success ? (
                  <CheckCircle2 className="w-8 h-8 text-green-500 flex-shrink-0" />
                ) : (
                  <XCircle className="w-8 h-8 text-red-500 flex-shrink-0" />
                )}
                <div>
                  <p className="font-semibold text-lg">
                    {result.success ? 'Redemption Successful' : 'Redemption Failed'}
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">{result.message}</p>
                  {result.item && (
                    <p className="text-sm mt-2">
                      <strong>{result.item.name}</strong>
                      {result.item.description ? ` — ${result.item.description}` : ''}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Keyboard shortcut hint */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 rounded-xl p-3">
            <Zap className="w-4 h-4" />
            <span>
              <strong>Pro tip:</strong> Hold the QR code steady 6–12 inches from the camera.
              Scans are rate-limited to prevent duplicate redemptions.
            </span>
          </div>
        </main>
      </div>
    </ProtectedRoute>
  )
}

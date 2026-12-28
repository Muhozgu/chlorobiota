import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence, useMotionValue, useTransform } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { ScrollArea } from '../components/ui/scroll-area';
import { Upload, Send, Sparkles, Info, ChevronRight, CheckCircle2, Zap, ArrowLeft, Camera, X, Stethoscope } from 'lucide-react';
import { ChlorobiotoaLogo } from '../components/ChlorobiotoaLogo';

// ── Types ─────────────────────────────────────────────────────────────────────

interface PlantInfo {
  commonName: string;
  scientificName: string;
  familyName: string;
}

interface DiseaseInfo {
  status: 'healthy' | 'diseased' | 'uncertain';
  name: string;
  description: string;
  confidence: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: Date;
}

// ── API helpers ───────────────────────────────────────────────────────────────

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

async function apiStartSession(file: File): Promise<string> {
  const form = new FormData();
  form.append('image', file);

  const res = await fetch(`${BASE_URL}/chat/start`, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Server error ${res.status}`);
  }

  const data = await res.json();
  return data.session_id as string;
}

async function apiSendMessage(sessionId: string, question: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/chat/message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId, question }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Server error ${res.status}`);
  }

  const data = await res.json();
  return data.answer as string;
}

async function apiClearSession(sessionId: string): Promise<void> {
  await fetch(`${BASE_URL}/chat/clear/${sessionId}`, { method: 'DELETE' });
}

// ── Component ─────────────────────────────────────────────────────────────────

export function PlantIdentifier() {
  const navigate = useNavigate();
  const isGuest = localStorage.getItem('isGuest') === 'true';

  // Image & session
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);

  // Plant data
  const [plantInfo, setPlantInfo] = useState<PlantInfo | null>(null);
  const [diseaseInfo, setDiseaseInfo] = useState<DiseaseInfo | null>(null);

  // Chat
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [inputMessage, setInputMessage] = useState('');

  // UI states
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Mouse parallax for logo
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const logoRotate = useTransform(mouseX, [-300, 300], [-5, 5]);
  const logoScale = useTransform(mouseY, [-300, 300], [0.95, 1.05]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      mouseX.set(e.clientX - window.innerWidth / 2);
      mouseY.set(e.clientY - window.innerHeight / 2);
    };
    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, [mouseX, mouseY]);

  // Auto-scroll chat
  useEffect(() => {
    if (chatMessages.length > 0) {
      scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [chatMessages, isTyping]);

  // Camera lifecycle
  useEffect(() => {
    if (!isCameraOpen) return;

    let isActive = true;
    setCameraError(null);

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not supported by this browser.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });

        if (!isActive) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }

        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to access the camera.';
        setCameraError(message);
      }
    };

    void startCamera();

    return () => {
      isActive = false;
      cameraStreamRef.current?.getTracks().forEach(track => track.stop());
      cameraStreamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [isCameraOpen]);

  // ── Drag handlers ──────────────────────────────────────────────────────────

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      processImage(file);
    }
  };

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) processImage(file);
  };

  const handleTakePhoto = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('The camera is not ready yet. Please wait a moment.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Unable to capture a photo in this browser.');
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, 'image/jpeg', 0.92)
    );

    if (!blob) {
      setCameraError('Unable to capture a photo. Please try again.');
      return;
    }

    const file = new File([blob], `plant-photo-${Date.now()}.jpg`, {
      type: 'image/jpeg',
    });
    setIsCameraOpen(false);
    void processImage(file);
  };

  // ── Core: process image ────────────────────────────────────────────────────

  const processImage = async (file: File) => {
    // Show local preview immediately — no waiting for the API
    const reader = new FileReader();
    reader.onloadend = () => setUploadedImage(reader.result as string);
    reader.readAsDataURL(file);

    await identifyPlant(file);
  };

  // ── Core: identify plant via FastAPI → Groq ────────────────────────────────

  const identifyPlant = async (file: File) => {
    setIsIdentifying(true);
    setChatMessages([]);
    setPlantInfo(null);
    setDiseaseInfo(null);
    setShowSuccess(false);
    setError(null);

    // Clean up previous session if one exists
    if (sessionId) {
      await apiClearSession(sessionId).catch(() => {});
      setSessionId(null);
    }

    try {
      // 1. Upload image → get session ID
      const sid = await apiStartSession(file);
      setSessionId(sid);

      // 2. Ask the model to identify the plant in structured JSON
      const identifyPrompt = `You are a botanist AI. Identify the plant in this image.
Respond ONLY with a valid JSON object in this exact format, no markdown, no extra text:
{
  "commonName": "Common name of the plant",
  "scientificName": "Scientific name in italics format",
  "familyName": "Plant family name",
  "diseaseStatus": "healthy",
  "diseaseName": "No visible disease",
  "diseaseDescription": "A concise explanation of the visible plant health or suspected disease",
  "diseaseConfidence": "High",
  "greeting": "One friendly sentence identifying the plant, summarizing the disease status, and inviting the user to ask questions about it"
}
Use "diseased" when visible symptoms suggest a disease, "healthy" when no visible disease is apparent, and "uncertain" when the image is unclear. Use "Unknown Plant" for the plant names and "uncertain" for diseaseStatus when you cannot identify a plant in the image.`;

      const rawAnswer = await apiSendMessage(sid, identifyPrompt);

      // 3. Parse JSON — strip any accidental markdown fences
      const cleaned = rawAnswer.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      await apiSendMessage(
        sid,
        "Great! From now on, answer all questions in plain conversational text. No JSON, no code blocks. and please use Human like response, so the user can feel the same way like talking to a real human. And also start with a description about the plant, and then answer the question. If you don't know the answer, say you don't know but try to give some helpful information related to the question."
      );

      setPlantInfo({
        commonName: parsed.commonName || 'Unknown Plant',
        scientificName: parsed.scientificName || '—',
        familyName: parsed.familyName || '—',
      });

      const diseaseStatus =
        parsed.diseaseStatus === 'diseased' ||
        parsed.diseaseStatus === 'healthy' ||
        parsed.diseaseStatus === 'uncertain'
          ? parsed.diseaseStatus
          : 'uncertain';

      setDiseaseInfo({
        status: diseaseStatus,
        name: parsed.diseaseName || 'Unable to determine',
        description: parsed.diseaseDescription || 'The image does not provide enough information to assess plant health.',
        confidence: parsed.diseaseConfidence || 'Low',
      });

      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);

      setChatMessages([
        {
          role: 'assistant',
          content: parsed.greeting || `I've identified your plant! What would you like to know about it?`,
          timestamp: new Date(),
        },
      ]);
    } catch (err: any) {
      const msg = err.message || 'An unexpected error occurred.';
      setError(msg);
      setChatMessages([
        {
          role: 'assistant',
          content: `Sorry, I couldn't identify this plant. ${msg} Please try uploading a clearer image.`,
          timestamp: new Date(),
        },
      ]);
    } finally {
      setIsIdentifying(false);
    }
  };

  // ── Core: send follow-up message ───────────────────────────────────────────

  const handleSendMessage = async () => {
    if (!inputMessage.trim() || !plantInfo || !sessionId || isTyping) return;

    const userMessage: ChatMessage = {
      role: 'user',
      content: inputMessage.trim(),
      timestamp: new Date(),
    };

    setChatMessages(prev => [...prev, userMessage]);
    setInputMessage('');
    setIsTyping(true);

    try {
      const answer = await apiSendMessage(sessionId, inputMessage.trim());
      setChatMessages(prev => [
        ...prev,
        { role: 'assistant', content: answer, timestamp: new Date() },
      ]);
    } catch (err: any) {
      setChatMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: `Sorry, something went wrong: ${err.message}`,
          timestamp: new Date(),
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  // ── Reset everything ───────────────────────────────────────────────────────

  const handleReset = async () => {
    if (sessionId) {
      await apiClearSession(sessionId).catch(() => {});
    }
    setSessionId(null);
    setUploadedImage(null);
    setPlantInfo(null);
    setDiseaseInfo(null);
    setChatMessages([]);
    setInputMessage('');
    setError(null);
    setShowSuccess(false);
    // Reset file input so the same file can be re-uploaded
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const suggestedQuestions = [
    'What are the ideal growing conditions?',
    'How often should I water it?',
    'Is this plant toxic to pets?',
    'How do I propagate it?',
  ];

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-dvh bg-gradient-to-br from-emerald-50 via-green-50 to-teal-50 relative overflow-x-hidden">

      {/* Animated background blobs */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <motion.div
          className="absolute top-20 left-20 w-64 h-64 bg-green-200/20 rounded-full blur-3xl"
          animate={{ scale: [1, 1.2, 1], opacity: [0.3, 0.5, 0.3] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute bottom-20 right-20 w-96 h-96 bg-emerald-300/20 rounded-full blur-3xl"
          animate={{ scale: [1.2, 1, 1.2], opacity: [0.5, 0.3, 0.5] }}
          transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut' }}
        />
      </div>

      {/* Success toast */}
      <AnimatePresence>
        {showSuccess && (
          <motion.div
            initial={{ opacity: 0, y: -100, scale: 0.8 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -100, scale: 0.8 }}
            transition={{ type: 'spring', damping: 20, stiffness: 300 }}
            className="fixed top-6 right-6 z-50 bg-white shadow-2xl rounded-2xl p-4 border border-green-200"
          >
            <div className="flex items-center gap-3">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1, rotate: 360 }}
                transition={{ delay: 0.2, type: 'spring', damping: 15 }}
              >
                <CheckCircle2 className="w-6 h-6 text-green-600" />
              </motion.div>
              <div>
                <p className="font-semibold text-gray-800">Plant Identified!</p>
                <p className="text-sm text-gray-500">Analysis complete</p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Camera modal */}
      <AnimatePresence>
        {isCameraOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Take a plant photo"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              className="w-full max-w-xl overflow-hidden rounded-3xl bg-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
                <div>
                  <h2 className="font-semibold text-gray-800">Take a plant photo</h2>
                  <p className="text-sm text-gray-500">Center the plant in the frame</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCameraOpen(false)}
                  className="rounded-full p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                  aria-label="Close camera"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="relative aspect-[4/3] bg-gray-950">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-cover"
                />
                {cameraError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-gray-950 p-8 text-center">
                    <p className="max-w-sm text-sm text-white">{cameraError}</p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center gap-3 p-5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsCameraOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleTakePhoto()}
                  disabled={Boolean(cameraError)}
                  className="gap-2 bg-green-600 hover:bg-green-700"
                >
                  <Camera className="h-5 w-5" />
                  Take photo
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="min-h-dvh flex flex-col relative z-10">

        {/* ── Header ── */}
        <motion.header
          initial={{ y: -100 }}
          animate={{ y: 0 }}
          transition={{ type: 'spring', damping: 20, stiffness: 200 }}
          className="bg-white/80 backdrop-blur-md border-b border-green-100 sticky top-0 z-20 shadow-sm"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 sm:gap-4 min-w-0">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate(isGuest ? '/' : '/dashboard')}
                className="hover:bg-green-50"
              >
                <ArrowLeft className="w-5 h-5" />
              </Button>
              <motion.div
                className="flex items-center gap-3"
                whileHover={{ scale: 1.02 }}
                transition={{ type: 'spring', stiffness: 400 }}
              >
                <motion.div
                  style={{ rotate: logoRotate, scale: logoScale }}
                  whileHover={{ rotate: 0, scale: 1.1 }}
                  transition={{ type: 'spring', stiffness: 300 }}
                >
                  <ChlorobiotoaLogo className="w-10 h-10" />
                </motion.div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold bg-gradient-to-r from-green-700 to-emerald-600 bg-clip-text text-transparent">
                    Chlorobiota
                  </h1>
                  <p className="hidden sm:block text-xs text-gray-500">AI-Powered Plant Identification</p>
                </div>
              </motion.div>
            </div>
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3 }}
              className="hidden md:flex items-center gap-2 text-sm text-gray-600"
            >
              <Sparkles className="w-4 h-4 text-green-600" />
              <span>Advanced ML Recognition</span>
            </motion.div>
          </div>
        </motion.header>

        {/* ── Main ── */}
        <div className="flex-1 overflow-visible lg:overflow-hidden">
          <div className="max-w-7xl mx-auto h-full p-4 sm:p-6">
            <div className="h-full grid grid-cols-1 lg:grid-cols-5 gap-4 sm:gap-6">

              {/* ── Left Panel ── */}
              <div className="lg:col-span-2 flex flex-col gap-4 sm:gap-6 overflow-visible lg:overflow-auto">

                {/* Upload card */}
                <motion.div
                  initial={{ opacity: 0, x: -50 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.1, type: 'spring', damping: 20 }}
                >
                  <Card className="overflow-hidden shadow-lg border-0 bg-white/90 backdrop-blur">
                    <div className="p-4 sm:p-6">
                      <motion.div
                        className="flex items-center justify-between mb-4"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.2 }}
                      >
                        <h2 className="font-semibold text-gray-800">Upload Image</h2>
                        <motion.div whileHover={{ rotate: 180 }} transition={{ duration: 0.3 }}>
                          <Info className="w-4 h-4 text-gray-400" />
                        </motion.div>
                      </motion.div>

                      <motion.div
                        onClick={() => fileInputRef.current?.click()}
                        onDragEnter={handleDragEnter}
                        onDragLeave={handleDragLeave}
                        onDragOver={handleDragOver}
                        onDrop={handleDrop}
                        className="relative group cursor-pointer"
                        whileHover={{ scale: 1.01 }}
                        whileTap={{ scale: 0.99 }}
                      >
                        <motion.div
                          className={`
                            border-2 border-dashed rounded-2xl overflow-hidden transition-all duration-300
                            ${uploadedImage
                              ? 'border-green-300 bg-green-50/50'
                              : isDragging
                              ? 'border-green-500 bg-green-100/50 scale-105'
                              : 'border-gray-300 hover:border-green-400 hover:bg-green-50/30'
                            }
                          `}
                          animate={{
                            borderColor: isDragging ? '#10b981' : uploadedImage ? '#86efac' : '#d1d5db',
                          }}
                        >
                          {uploadedImage ? (
                            <motion.div
                              className="relative"
                              initial={{ opacity: 0, scale: 0.8 }}
                              animate={{ opacity: 1, scale: 1 }}
                              transition={{ type: 'spring', damping: 15 }}
                            >
                              <img
                                src={uploadedImage}
                                alt="Uploaded plant"
                                className="w-full h-56 sm:h-80 object-cover"
                              />
                              <motion.div
                                className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors flex items-center justify-center"
                                initial={{ opacity: 0 }}
                                whileHover={{ opacity: 1 }}
                              >
                                <motion.div
                                  className="bg-white/90 backdrop-blur rounded-full p-3"
                                  initial={{ scale: 0 }}
                                  whileHover={{ scale: 1 }}
                                  transition={{ type: 'spring', stiffness: 400 }}
                                >
                                  <Upload className="w-5 h-5 text-green-600" />
                                </motion.div>
                              </motion.div>
                            </motion.div>
                          ) : (
                            <div className="p-8 sm:p-12 flex flex-col items-center gap-4">
                              <motion.div
                                className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center"
                                animate={{ y: isDragging ? -10 : 0, scale: isDragging ? 1.1 : 1 }}
                                transition={{ type: 'spring', stiffness: 300 }}
                              >
                                <Upload className="w-8 h-8 text-green-600" />
                              </motion.div>
                              <div className="text-center">
                                <p className="font-medium text-gray-700">Drop your image here</p>
                                <p className="text-sm text-gray-500 mt-1">or click to browse</p>
                              </div>
                              <p className="text-xs text-gray-400">PNG, JPG, WEBP • Max 10MB</p>
                            </div>
                          )}
                        </motion.div>
                      </motion.div>

                      <div className="mt-4 flex items-center gap-3">
                        <div className="h-px flex-1 bg-gray-200" />
                        <span className="text-xs font-medium uppercase tracking-wide text-gray-400">or</span>
                        <div className="h-px flex-1 bg-gray-200" />
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setIsCameraOpen(true)}
                        className="mt-4 w-full gap-2 border-green-200 text-green-700 hover:bg-green-50"
                      >
                        <Camera className="h-5 w-5" />
                        Take a photo with your camera
                      </Button>

                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleImageUpload}
                        className="hidden"
                      />

                      {/* Reset link — only shown after upload */}
                      <AnimatePresence>
                        {uploadedImage && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="mt-3 text-center"
                          >
                            <button
                              onClick={(e) => { e.stopPropagation(); handleReset(); }}
                              className="text-sm text-gray-400 hover:text-green-600 transition-colors"
                            >
                              ↩ Upload a different image
                            </button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </Card>
                </motion.div>

                {/* Results card */}
                <AnimatePresence mode="wait">
                  {(plantInfo || isIdentifying) && (
                    <motion.div
                      initial={{ opacity: 0, y: 50, scale: 0.9 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -50, scale: 0.9 }}
                      transition={{ type: 'spring', damping: 20, stiffness: 200 }}
                    >
                      <Card className="shadow-lg border-0 bg-white/90 backdrop-blur overflow-hidden">
                        <motion.div
                          className="bg-gradient-to-r from-green-600 to-emerald-600 p-6 text-white"
                          initial={{ x: -100 }}
                          animate={{ x: 0 }}
                          transition={{ type: 'spring', damping: 20 }}
                        >
                          <h2 className="font-semibold flex items-center gap-2">
                            <motion.div
                              animate={{ rotate: 360 }}
                              transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}
                            >
                              <Sparkles className="w-5 h-5" />
                            </motion.div>
                            Plant Analysis
                          </h2>
                        </motion.div>

                        {isIdentifying ? (
                          <motion.div
                            className="p-12 flex flex-col items-center gap-4"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                          >
                            <div className="relative">
                              <motion.div
                                className="w-16 h-16 rounded-full border-4 border-green-100"
                                animate={{ scale: [1, 1.2, 1] }}
                                transition={{ duration: 1.5, repeat: Infinity }}
                              />
                              <motion.div
                                className="absolute inset-0 w-16 h-16 rounded-full border-4 border-transparent border-t-green-600"
                                animate={{ rotate: 360 }}
                                transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                              />
                            </div>
                            <div className="text-center">
                              <p className="font-medium text-gray-700">Analyzing your plant...</p>
                              <p className="text-sm text-gray-500 mt-1">Using advanced AI recognition</p>
                            </div>
                          </motion.div>
                        ) : plantInfo && (
                          <div className="p-6 grid gap-6 md:grid-cols-2">
                            <div>
                              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
                                Identification
                              </h3>
                              <div className="space-y-3">
                                {[
                                  { label: 'Common Name', value: plantInfo.commonName, style: 'text-xl font-bold text-gray-900' },
                                  { label: 'Scientific Name', value: plantInfo.scientificName, style: 'text-lg italic text-gray-700 font-medium' },
                                  { label: 'Family', value: plantInfo.familyName, style: 'text-lg text-gray-700 font-medium' },
                                ].map((item, i) => (
                                  <motion.div
                                    key={item.label}
                                    className="group hover:bg-green-50/50 p-4 rounded-xl transition-colors cursor-pointer"
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.2 + i * 0.1 }}
                                    whileHover={{ x: 5 }}
                                  >
                                    <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">
                                      {item.label}
                                    </p>
                                    <p className={item.style}>{item.value}</p>
                                  </motion.div>
                                ))}
                              </div>
                            </div>

                            {diseaseInfo && (
                              <div className="border-t border-gray-100 pt-6 md:border-l md:border-t-0 md:pl-6 md:pt-0">
                                <div className="mb-4 flex items-center gap-2">
                                  <Stethoscope className="h-5 w-5 text-green-600" />
                                  <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
                                    Disease Detection
                                  </h3>
                                </div>
                                <div className="space-y-4">
                                  <span
                                    className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${
                                      diseaseInfo.status === 'healthy'
                                        ? 'bg-green-100 text-green-700'
                                        : diseaseInfo.status === 'diseased'
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-gray-100 text-gray-600'
                                    }`}
                                  >
                                    {diseaseInfo.status === 'healthy'
                                      ? 'No visible disease'
                                      : diseaseInfo.status === 'diseased'
                                        ? 'Disease suspected'
                                        : 'Uncertain'}
                                  </span>
                                  <div>
                                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                                      Assessment
                                    </p>
                                    <p className="mt-1 font-semibold text-gray-900">{diseaseInfo.name}</p>
                                  </div>
                                  <p className="text-sm leading-relaxed text-gray-600">
                                    {diseaseInfo.description}
                                  </p>
                                  <p className="text-xs text-gray-500">
                                    Confidence: <span className="font-medium text-gray-700">{diseaseInfo.confidence}</span>
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </Card>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* ── Right Panel: Chat ── */}
              <motion.div
                className="lg:col-span-3 flex flex-col min-h-[65dvh] lg:min-h-0"
                initial={{ opacity: 0, x: 50 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2, type: 'spring', damping: 20 }}
              >
                <Card className="shadow-lg border-0 bg-white/90 backdrop-blur flex flex-col overflow-hidden flex-1 min-h-0">

                  {/* Chat header */}
                  <motion.div
                    className="bg-gradient-to-r from-green-600 to-emerald-600 p-4 sm:p-6 text-white flex-shrink-0"
                    initial={{ y: -50 }}
                    animate={{ y: 0 }}
                    transition={{ type: 'spring', damping: 15 }}
                  >
                    <h2 className="font-semibold flex items-center gap-2">
                      <Zap className="w-5 h-5" />
                      Plant Research Assistant
                    </h2>
                    <p className="text-sm text-green-100 mt-1">
                      Ask anything about care, habitat, propagation, and more
                    </p>
                  </motion.div>

                  {/* Messages */}
                  <ScrollArea className="flex-1 min-h-0">
                    <div className="p-4 sm:p-6">
                      {chatMessages.length === 0 && !plantInfo ? (
                        <motion.div
                          className="h-full flex flex-col items-center justify-center text-center p-6 sm:p-12"
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ delay: 0.4 }}
                        >
                          <motion.div
                            className="w-20 h-20 rounded-full bg-green-100 flex items-center justify-center mb-6"
                            animate={{ scale: [1, 1.05, 1], rotate: [0, 5, -5, 0] }}
                            transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                          >
                            <ChlorobiotoaLogo className="w-12 h-12" />
                          </motion.div>
                          <motion.h3
                            className="text-xl font-semibold text-gray-700 mb-2"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.5 }}
                          >
                            Welcome to Chlorobiota
                          </motion.h3>
                          <motion.p
                            className="text-gray-500 max-w-md"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.6 }}
                          >
                            Upload a plant image to get started. I'll identify it and answer
                            all your questions about care, growth, and more.
                          </motion.p>
                        </motion.div>
                      ) : (
                        <div className="space-y-6">
                          <AnimatePresence mode="popLayout">
                            {chatMessages.map((message, index) => (
                              <motion.div
                                key={index}
                                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.95 }}
                                transition={{
                                  type: 'spring',
                                  damping: 25,
                                  stiffness: 300,
                                  delay: index * 0.05,
                                }}
                                className={`flex gap-3 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
                              >
                                {message.role === 'assistant' && (
                                  <motion.div
                                    className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center flex-shrink-0"
                                    initial={{ scale: 0, rotate: -180 }}
                                    animate={{ scale: 1, rotate: 0 }}
                                    transition={{ type: 'spring', delay: index * 0.05 + 0.1 }}
                                  >
                                    <ChlorobiotoaLogo className="w-5 h-5" />
                                  </motion.div>
                                )}
                                <motion.div
                                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 sm:px-5 py-3 ${
                                    message.role === 'user'
                                      ? 'bg-gradient-to-r from-green-600 to-emerald-600 text-white shadow-md'
                                      : 'bg-gray-100 text-gray-800 shadow-sm'
                                  }`}
                                  whileHover={{ scale: 1.02 }}
                                  transition={{ type: 'spring', stiffness: 400 }}
                                >
                                  <p className="leading-relaxed">{message.content}</p>
                                </motion.div>
                              </motion.div>
                            ))}
                          </AnimatePresence>

                          {/* Typing indicator */}
                          <AnimatePresence>
                            {isTyping && (
                              <motion.div
                                className="flex gap-3 items-start"
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                              >
                                <motion.div
                                  className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center"
                                  initial={{ scale: 0 }}
                                  animate={{ scale: 1 }}
                                  transition={{ type: 'spring' }}
                                >
                                  <ChlorobiotoaLogo className="w-5 h-5" />
                                </motion.div>
                                <div className="bg-gray-100 rounded-2xl px-5 py-3">
                                  <div className="flex gap-1">
                                    {[0, 1, 2].map((i) => (
                                      <motion.div
                                        key={i}
                                        className="w-2 h-2 bg-gray-400 rounded-full"
                                        animate={{ y: [0, -8, 0] }}
                                        transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.15 }}
                                      />
                                    ))}
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          {/* Suggested questions */}
                          {chatMessages.length > 0 && chatMessages.length < 3 && !isTyping && (
                            <motion.div
                              className="pt-4"
                              initial={{ opacity: 0, y: 20 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: 0.5 }}
                            >
                              <p className="text-xs text-gray-500 mb-3 font-medium">Suggested questions:</p>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {suggestedQuestions.map((question, idx) => (
                                  <motion.button
                                    key={idx}
                                    onClick={() => setInputMessage(question)}
                                    className="text-left text-sm px-4 py-3 rounded-xl bg-green-50 hover:bg-green-100 text-gray-700 transition-colors border border-green-100 hover:border-green-200 flex items-center justify-between group"
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    transition={{ delay: 0.6 + idx * 0.1 }}
                                    whileHover={{ scale: 1.02, x: 5 }}
                                    whileTap={{ scale: 0.98 }}
                                  >
                                    <span>{question}</span>
                                    <motion.div
                                      initial={{ x: -5, opacity: 0 }}
                                      whileHover={{ x: 0, opacity: 1 }}
                                    >
                                      <ChevronRight className="w-4 h-4 text-green-600" />
                                    </motion.div>
                                  </motion.button>
                                ))}
                              </div>
                            </motion.div>
                          )}

                          <div ref={scrollRef} />
                        </div>
                      )}
                    </div>
                  </ScrollArea>

                  {/* Input bar */}
                  <motion.div
                    className="p-4 sm:p-6 border-t border-gray-100 bg-gray-50/50 flex-shrink-0"
                    initial={{ y: 50 }}
                    animate={{ y: 0 }}
                    transition={{ type: 'spring', damping: 20 }}
                  >
                    <div className="flex gap-3">
                      <motion.div className="flex-1" whileFocus={{ scale: 1.01 }}>
                        <Input
                          value={inputMessage}
                          onChange={(e) => setInputMessage(e.target.value)}
                          onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
                          placeholder={
                            plantInfo
                              ? 'Ask about care, habitat, toxicity...'
                              : 'Upload an image to start chatting'
                          }
                          disabled={!plantInfo || isTyping}
                          className="flex-1 border-gray-200 focus:border-green-400 focus:ring-green-400 rounded-xl h-12"
                        />
                      </motion.div>
                      <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
                        <Button
                          onClick={handleSendMessage}
                          disabled={!plantInfo || !inputMessage.trim() || isTyping}
                          className="bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 rounded-xl px-6 h-12 shadow-md hover:shadow-lg transition-all"
                        >
                          <motion.div animate={isTyping ? { rotate: 360 } : {}} transition={{ duration: 0.5 }}>
                            <Send className="w-5 h-5" />
                          </motion.div>
                        </Button>
                      </motion.div>
                    </div>
                  </motion.div>
                </Card>
              </motion.div>

            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
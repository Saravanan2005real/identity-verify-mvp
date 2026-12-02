import { StatusBar } from 'expo-status-bar';
import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity, Dimensions, Modal, Image, ActivityIndicator, Platform, TextInput } from 'react-native';
import SignInScreen from './SignInScreen';
import * as Linking from 'expo-linking';
import { supabase } from './lib/supabase';
import { signOut } from './src/services/auth';

const { width } = Dimensions.get('window');

const isDev = process.env.NODE_ENV === 'development' || process.env.APP_ENV === 'development';

const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_BASE_URL || (isDev ? 'http://localhost:5001' : '')
).replace(/\/+$/, '');

const VERIFY_BASE_URL = (
  process.env.EXPO_PUBLIC_VERIFY_BASE_URL || (isDev ? 'http://localhost:5174' : '')
).replace(/\/+$/, '');

// Zudoc Official Theme Palette - Matching zudoc.co
const COLORS = {
  primary: '#008080', // Zudoc Teal
  primaryHover: '#006565',
  primaryLight: 'rgba(0, 128, 128, 0.08)',
  primaryBorder: 'rgba(0, 128, 128, 0.22)',
  accent: '#00baa7', // Mint / Aqua
  cyan: '#0e7490', // Deep Cyan
  background: '#F7F9FB', // Zudoc Clean Slate White
  card: '#ffffff',
  surface: '#ffffff',
  textMain: '#0f172a',
  textMuted: '#64748b',
  border: '#e2e8f0',
  danger: '#ef4444',
  success: '#10b981',
  warning: '#f59e0b',
};

const PLACEHOLDER_IMAGE = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140"><rect width="140" height="140" fill="%23f1f5f9" rx="8"/><path d="M40 95 L65 65 L80 82 L95 62 L115 95 Z" fill="%23cbd5e1"/><circle cx="55" cy="50" r="8" fill="%23cbd5e1"/><text x="70" y="120" text-anchor="middle" fill="%2394a3b8" font-size="11" font-family="sans-serif">Unavailable</text></svg>';

const DEFAULT_PREBUILT_PIPELINES = [
  {
    pid: 'FLOW-AADHAAR',
    name: 'Aadhaar & Face Verification',
    modules: ['Aadhaar & Face Verification'],
    flowParams: 'FORM,AADHAAR_FACE',
    link: 'http://localhost:5174/verify.html?flow=FORM%2CAADHAAR_FACE&pid=FLOW-AADHAAR',
    status: 'published',
    created_at: 'Live',
    themeColor: '#008080',
    fields: [
      { id: 'f1', title: 'Full Legal Name', type: 'short_answer', required: true },
      { id: 'f2', title: 'Work Email Address', type: 'short_answer', required: true },
      { id: 'f3', title: 'Date of Birth', type: 'date', required: true }
    ],
    flowBlocks: [
      { id: 'q-1', kind: 'question', type: 'short_answer', title: 'Full Legal Name', required: true },
      { id: 'q-2', kind: 'question', type: 'short_answer', title: 'Work Email Address', required: true },
      { id: 'q-3', kind: 'question', type: 'date', title: 'Date of Birth', required: true },
      { id: 'm-1', kind: 'module', moduleId: 'AADHAAR_FACE', name: 'Aadhaar & Face Verification' }
    ]
  },
  {
    pid: 'FLOW-PAN',
    name: 'PAN & Face Verification',
    modules: ['PAN & Face Verification'],
    flowParams: 'FORM,PAN_FACE',
    link: 'http://localhost:5174/verify.html?flow=FORM%2CPAN_FACE&pid=FLOW-PAN',
    status: 'published',
    created_at: 'Live',
    themeColor: '#008080',
    fields: [
      { id: 'f1', title: 'Full Legal Name', type: 'short_answer', required: true },
      { id: 'f2', title: 'Work Email Address', type: 'short_answer', required: true },
      { id: 'f3', title: 'Date of Birth', type: 'date', required: true }
    ],
    flowBlocks: [
      { id: 'q-1', kind: 'question', type: 'short_answer', title: 'Full Legal Name', required: true },
      { id: 'q-2', kind: 'question', type: 'short_answer', title: 'Work Email Address', required: true },
      { id: 'q-3', kind: 'question', type: 'date', title: 'Date of Birth', required: true },
      { id: 'm-1', kind: 'module', moduleId: 'PAN_FACE', name: 'PAN & Face Verification' }
    ]
  }
];

function SignedAssetImage({ file, style, placeholderText }) {
  const [signedUrl, setSignedUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    let active = true;
    if (!file) {
      setSignedUrl(null);
      setLoading(false);
      return;
    }

    if (file.startsWith('data:image/') || file.startsWith('blob:') || file.startsWith('http://') || file.startsWith('https://')) {
      setSignedUrl(file);
      setLoading(false);
      return;
    }

    const fetchSignedUrl = async () => {
      setLoading(true);
      setHasError(false);
      try {
        const cleanFile = file.split('?')[0].split('/').pop();
        if (!cleanFile) {
          if (active) { setHasError(true); setLoading(false); }
          return;
        }

        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};

        const res = await fetch(`${API_BASE_URL}/api/v1/assets/sign?file=${encodeURIComponent(cleanFile)}`, { headers });
        if (!active) return;

        if (res.status === 403 || res.status === 404 || !res.ok) {
          setHasError(true);
          setSignedUrl(PLACEHOLDER_IMAGE);
          setLoading(false);
          return;
        }

        const data = await res.json();
        const url = data.signed_url || data.url;
        if (url) {
          setSignedUrl(url.startsWith('http') ? url : `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`);
        } else {
          setHasError(true);
          setSignedUrl(PLACEHOLDER_IMAGE);
        }
      } catch (err) {
        if (active) {
          setHasError(true);
          setSignedUrl(PLACEHOLDER_IMAGE);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchSignedUrl();
    return () => { active = false; };
  }, [file]);

  if (loading) {
    return (
      <View style={[style, { backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="small" color="#0f766e" />
      </View>
    );
  }

  if (hasError || !signedUrl) {
    return (
      <Image
        source={{ uri: PLACEHOLDER_IMAGE }}
        style={style}
      />
    );
  }

  return (
    <Image
      source={{ uri: signedUrl }}
      style={style}
      onError={() => { setHasError(true); setSignedUrl(PLACEHOLDER_IMAGE); }}
    />
  );
}

export default function App() {
  const isWeb = width > 768;
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');

  // --- Dashboard State ---
  const [stats, setStats] = useState({ pipelines_built: 0, links_generated: 0, verifications_completed: 0 });
  const [recentVerifications, setRecentVerifications] = useState([]);
  const [rawSupabaseRows, setRawSupabaseRows] = useState([]);
  const [refreshingData, setRefreshingData] = useState(false);
  const [actionToast, setActionToast] = useState('');

  const showActionToast = (msg) => {
    setActionToast(msg);
    setTimeout(() => {
      setActionToast(prev => (prev === msg ? '' : prev));
    }, 3000);
  };

  // --- Pipeline Builder & Manage Links State ---
  const [availableModules, setAvailableModules] = useState([]);
  const [pipeline, setPipeline] = useState([]);
  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);
  // Refs: keep sync copies so drop handler never reads stale closure values
  const draggedIndexRef = useRef(null);
  const dragOverIndexRef = useRef(null);
  const [savedPipelines, setSavedPipelines] = useState([]);
  const [selectedPipeline, setSelectedPipeline] = useState(null);
  const [pipelineDetailVisible, setPipelineDetailVisible] = useState(false);
  
  const [generatedLink, setGeneratedLink] = useState('');
  const [modalVisible, setModalVisible] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [currentPid, setCurrentPid] = useState(null);
  const [publishStep, setPublishStep] = useState('ready'); // 'ready' (saved, ready to publish) | 'published' (live, link shareable)

  const publishForm = async () => {
    setPublishStep('published');
    if (currentPid) {
      setSavedPipelines(prev => prev.map(p => p.pid === currentPid ? { ...p, status: 'published' } : p));

      // Sync published status directly to `public.forms`
      try {
        const { error: fErr } = await supabase.from('forms').update({
          status: 'published',
          updated_at: new Date().toISOString()
        }).eq('pid', currentPid);
        if (fErr) console.warn("Could not publish form in forms table:", fErr.message);
      } catch (fErr) {
        console.warn("Could not publish form in forms table:", fErr);
      }
    }
  };

  // --- Google Forms Hub State ---
  const [formSearchQuery, setFormSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'published' | 'draft'
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'grid'
  const [sortOrder, setSortOrder] = useState('newest'); // 'newest' | 'az' | 'za'
  const [activeMenuPid, setActiveMenuPid] = useState(null);
  const [showTemplateGallery, setShowTemplateGallery] = useState(true);

  // --- Form & Pipeline Builder State ---
  const [formTitle, setFormTitle] = useState('Untitled form');
  const [formDescription, setFormDescription] = useState('');
  const [flowBlocks, setFlowBlocks] = useState([
    {
      id: 'q-demo-1',
      kind: 'question',
      title: 'Full Legal Name',
      type: 'short_answer',
      required: true,
      options: []
    },
    {
      id: 'q-demo-2',
      kind: 'question',
      title: 'Work Email Address',
      type: 'short_answer',
      required: true,
      options: []
    },
    {
      id: 'mod-demo-1',
      kind: 'module',
      moduleId: 'AADHAAR_FACE',
      name: 'Aadhaar & Face Verification',
      desc: 'Combined Aadhaar Document OCR + Live Face Match & Liveness',
      icon: '🆔'
    }
  ]);
  const [formFields, setFormFields] = useState([]);
  const [activeFieldId, setActiveFieldId] = useState('q-1');
  const [hoveredGapIndex, setHoveredGapIndex] = useState(null);
  const [openInserterIndex, setOpenInserterIndex] = useState(null);
  const [formPreviewVisible, setFormPreviewVisible] = useState(false);
  const [previewActivePageIndex, setPreviewActivePageIndex] = useState(0);
  const [addStepModalVisible, setAddStepModalVisible] = useState(false);
  const [addStepInsertIndex, setAddStepInsertIndex] = useState(null);
  const [addStepActiveTab, setAddStepActiveTab] = useState('modules');

  // Sync formFields & pipeline from unified flowBlocks
  useEffect(() => {
    const fields = flowBlocks.filter(b => b.kind === 'question');
    setFormFields(fields);
    const mods = flowBlocks.filter(b => b.kind === 'module').map(b => ({
      id: b.moduleId,
      name: b.name,
      desc: b.desc,
      uniqueId: b.id
    }));
    setPipeline(mods);
  }, [flowBlocks]);

  const copyToClipboard = (text) => {
    if (!text) return;
    const cleanText = typeof text === 'string' ? text.replace(/\/verify\.html\/+verify\.html/g, '/verify.html') : text;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(cleanText);
      setLinkCopied(true);
      showActionToast('📋 Verification link copied to clipboard!');
      setTimeout(() => setLinkCopied(false), 2500);
    }
  };

  // --- Manual Review State ---
  const [reviewQueue, setReviewQueue] = useState([]);
  const [reviewFolderFilter, setReviewFolderFilter] = useState('all'); // 'all' | pid
  const [reviewNotice, setReviewNotice] = useState('');
  const [selectedReview, setSelectedReview] = useState(null);
  const [reviewModalVisible, setReviewModalVisible] = useState(false);
  const [isAiRunning, setIsAiRunning] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [aiError, setAiError] = useState(null);

  useEffect(() => {
    // 1. Supabase Session Detection
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setCurrentUser(session.user);
        setIsAuthenticated(true);
      }
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        setCurrentUser(session.user);
        setIsAuthenticated(true);
      } else {
        setCurrentUser(null);
        setIsAuthenticated(false);
      }
    });

    // Handle deep link authentication (e.g., verifyyy://auth/callback)
    const handleAuthUrl = async (url) => {
      if (!url) return;
      try {
        const { queryParams } = Linking.parse(url);
        if (queryParams?.code) {
          await supabase.auth.exchangeCodeForSession(queryParams.code);
        } else if (url.includes('#')) {
          const hash = url.split('#')[1];
          const params = new URLSearchParams(hash);
          const access_token = params.get('access_token');
          const refresh_token = params.get('refresh_token');
          if (access_token && refresh_token) {
            await supabase.auth.setSession({ access_token, refresh_token });
          }
        }
      } catch (err) {
        console.warn('Deep link authentication error:', err);
      }
    };

    // Inject Zudoc Brand Fonts (Rival Sans & Manrope) & Tab Title
    if (typeof document !== 'undefined') {
      if (!document.getElementById('zudoc-font-rival-sans')) {
        const linkRival = document.createElement('link');
        linkRival.id = 'zudoc-font-rival-sans';
        linkRival.rel = 'stylesheet';
        linkRival.href = 'https://api.fontshare.com/v2/css?f[]=rival-sans@700,800&display=swap';
        document.head.appendChild(linkRival);
      }
      if (!document.getElementById('zudoc-font-manrope')) {
        const linkManrope = document.createElement('link');
        linkManrope.id = 'zudoc-font-manrope';
        linkManrope.rel = 'stylesheet';
        linkManrope.href = 'https://fonts.googleapis.com/css2?family=Manrope:wght@300;400;500;600;700;800&display=swap';
        document.head.appendChild(linkManrope);
      }
      document.title = 'Zudoc | eKYC Studio';
    }

    Linking.getInitialURL().then(handleAuthUrl);
    const linkSub = Linking.addEventListener('url', ({ url }) => handleAuthUrl(url));

    // 2. Initialize clean empty state and load authoritative records from Supabase (`forms` + `form_submissions`)
    setStats({ pipelines_built: 0, links_generated: 0, verifications_completed: 0 });
    setRecentVerifications([]);
    setSavedPipelines([]);

    // Fetch live forms & submissions from Supabase
    fetchSupabaseData();

    // Available modules for pipeline builder
    setAvailableModules([
      {"id": "AADHAAR_FACE", "name": "Aadhaar & Face Verification", "desc": "Combined Aadhaar Document OCR + Live Face Match & Liveness"},
      {"id": "PAN_FACE", "name": "PAN & Face Verification", "desc": "Combined PAN Card Document OCR + Live Face Match & Liveness"},
      {"id": "PAN", "name": "PAN Verification (OCR)", "desc": "PAN Card OCR Extraction & Verification"},
      {"id": "AADHAAR", "name": "Aadhaar Verification (OCR)", "desc": "Aadhaar Card OCR Extraction & Verification"},
      {"id": "EYE_TRACKING", "name": "Eye Tracking & Attention", "desc": "WebGazer eye tracking calibration"},
      {"id": "HUMAN_REVIEW", "name": "Human Review Queue", "desc": "Manual Human Review Audit Queue"}
    ]);

    return () => {
      authListener?.subscription?.unsubscribe();
      linkSub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (isAuthenticated && (pipelineDetailVisible || activeTab === 'dashboard' || activeTab === 'links' || activeTab === 'review')) {
      fetchSupabaseData();
    }
  }, [isAuthenticated, activeTab, pipelineDetailVisible]);

  const fetchSupabaseData = async () => {
    setRefreshingData(true);
    try {
      // Query authoritative normalized tables (`public.forms` and `public.form_submissions`)
      const [formsRes, subsRes] = await Promise.all([
        supabase.from('forms').select('*').order('created_at', { ascending: false }),
        supabase.from('form_submissions').select('*').order('created_at', { ascending: false })
      ]);

      if (formsRes.error) {
        console.warn("Supabase forms query error:", formsRes.error.message);
      }
      if (subsRes.error) {
        console.warn("Supabase form_submissions query error:", subsRes.error.message);
      }

      const formsRows = (!formsRes.error && Array.isArray(formsRes.data)) ? formsRes.data : [];
      const submissionRows = (!subsRes.error && Array.isArray(subsRes.data)) ? subsRes.data : [];

      // 1. Map forms directly from `public.forms` (0 rows in DB = 0 pipelines in UI)
      const normalizedForms = formsRows
        .filter(r => r.status !== 'archived')
        .map(r => ({
          id: r.id,
          pid: r.pid,
          name: r.title || 'Untitled form',
          description: r.description || '',
          fields: r.fields || [],
          flowBlocks: r.flow_blocks || [],
          pages: r.pages || [],
          modules: r.modules || [],
          flowParams: r.flow_params || 'FORM,AADHAAR_FACE',
          link: (r.share_link || '').replace(/\/verify\.html\/+verify\.html/g, '/verify.html') || `http://localhost:5174/verify.html?flow=${encodeURIComponent(r.flow_params || 'FORM,AADHAAR_FACE')}&pid=${r.pid}`,
          status: r.status || 'draft',
          created_at: r.created_at ? new Date(r.created_at).toLocaleDateString() : 'Live',
          themeColor: r.theme_color || '#008080'
        }));

      setSavedPipelines(normalizedForms);

      const pipelineNameByPid = {};
      const pipelineNameById = {};
      const pipelineByPid = {};
      const pipelineById = {};
      normalizedForms.forEach(m => {
        if (m.pid) {
          pipelineNameByPid[m.pid] = m.name || m.pid;
          pipelineByPid[m.pid] = m;
        }
        if (m.id) {
          pipelineNameById[m.id] = m.name || m.pid;
          pipelineById[m.id] = m;
        }
      });

      // 2. Map submissions directly from `public.form_submissions`
      const mappedVers = submissionRows.map((s, idx) => {
        const isMatched = (s.face_match_verified === true || s.overall_status === 'APPROVED');
        const isFailed = (s.overall_status === 'FAILED' || s.overall_status === 'REJECTED');
        const pId = s.pid || '';
        const parentForm = (s.form_id && pipelineById[s.form_id]) || (pId && pipelineByPid[pId]) || null;
        const resolvedFormTitle = parentForm?.name || (s.form_id && pipelineNameById[s.form_id]) || (pId && pipelineNameByPid[pId]) || pId || 'Form';

        const rawAnswers = (s.answers && typeof s.answers === 'object' && !Array.isArray(s.answers)) ? s.answers : {};
        const cleanAnswers = {};
        Object.entries(rawAnswers).forEach(([k, v]) => {
          if (!String(k).startsWith('__')) {
            cleanAnswers[k] = v;
          }
        });

        const derivedFormModules = (parentForm?.modules && parentForm.modules.length > 0)
          ? parentForm.modules
          : (parentForm?.flowBlocks || []).filter(b => b.kind === 'module').map(m => m.moduleId).filter(Boolean);
        const configuredModules = derivedFormModules.length > 0
          ? derivedFormModules
          : (Array.isArray(rawAnswers.__pipeline_modules) ? rawAnswers.__pipeline_modules : []);
        const hasSelfieModule = configuredModules.some(m => String(m).toUpperCase().includes('FACE'));

        const storedProofs = Array.isArray(rawAnswers.__uploaded_proofs) ? rawAnswers.__uploaded_proofs : [];
        const uploadedProofs = [...storedProofs];
        if (uploadedProofs.length === 0) {
          if (s.extracted_face_url) {
            uploadedProofs.push({
              id: `doc-${idx}`,
              kind: 'module_document',
              label: `${(s.document_type || 'ID').toUpperCase()} Document`,
              fileName: 'document_photo',
              mimeType: 'image/jpeg',
              dataUrl: s.extracted_face_url
            });
          }
          if (s.live_holder_face_url) {
            uploadedProofs.push({
              id: `selfie-${idx}`,
              kind: 'module_selfie',
              label: 'Live Webcam Selfie',
              fileName: 'live_selfie',
              mimeType: 'image/jpeg',
              dataUrl: s.live_holder_face_url
            });
          }
        }

        const primaryDocProof = uploadedProofs.find(p => p.kind !== 'module_selfie' && p.dataUrl && (!p.mimeType || p.mimeType.startsWith('image/'))) || null;
        const primarySelfieProof = uploadedProofs.find(p => p.kind === 'module_selfie' && p.dataUrl) || null;

        return {
          id: s.session_id ? `APP-${s.session_id.substr(0, 6).toUpperCase()}` : `APP-00${idx + 1}`,
          form_id: s.form_id,
          session_id: s.session_id,
          pipeline_id: pId,
          form_title: resolvedFormTitle,
          user: s.applicant_name || (cleanAnswers['Full Legal Name'] || cleanAnswers['Name'] || cleanAnswers['Work Email Address']) || s.id_number || `Applicant-${idx + 1}`,
          email: s.applicant_email || (cleanAnswers['Work Email Address'] || cleanAnswers['Email']) || null,
          dob: s.dob || (cleanAnswers['Date of Birth'] || cleanAnswers['DOB']) || null,
          id_number: s.id_number || ((s.extracted_face_url || primaryDocProof?.dataUrl) ? 'Pending AI' : '—'),
          doc_type: (s.document_type || 'FORM').toUpperCase(),
          date: s.created_at ? new Date(s.created_at).toLocaleDateString() : 'Recently',
          status: isMatched ? 'APPROVED' : (isFailed ? 'REJECTED' : (s.overall_status === 'MANUAL_REVIEW' ? 'NEEDS_REVIEW' : 'PENDING')),
          matched: isMatched,
          answers: cleanAnswers,
          uploaded_proofs: uploadedProofs,
          configured_modules: configuredModules,
          has_selfie_module: hasSelfieModule,
          extracted_face_url: s.extracted_face_url || primaryDocProof?.dataUrl || null,
          live_holder_face_url: s.live_holder_face_url || primarySelfieProof?.dataUrl || null,
          pipeline_results: s.ai_results || null,
          reason: s.overall_status === 'MANUAL_REVIEW' ? 'Ready for Local AI Verification' : 'Awaiting Local AI / Manual Verification',
          rawRow: {
            ...s,
            metadata: {
              pid: s.pid,
              pipelineId: s.pid,
              answers: cleanAnswers,
              uploaded_proofs: uploadedProofs,
              pipeline_modules: configuredModules,
              ai_results: s.ai_results || null,
              form_title: resolvedFormTitle
            }
          }
        };
      });

      setRawSupabaseRows(submissionRows);
      setRecentVerifications(mappedVers);

      // 3. Populate Manual Review Queue strictly from unapproved `public.form_submissions`
      const reviewItems = mappedVers.filter(v => v.status !== 'APPROVED' && v.status !== 'REJECTED');
      setReviewQueue(reviewItems);

      // 4. Exact live KPI counts from Supabase
      setStats({
        pipelines_built: normalizedForms.length,
        links_generated: normalizedForms.filter(p => p.status === 'published').length,
        verifications_completed: mappedVers.filter(v => v.status === 'APPROVED').length
      });
    } catch (err) {
      console.warn("Supabase live fetch error:", err);
    } finally {
      setRefreshingData(false);
    }
  };

  const partitionFlowBlocks = (blocks) => {
    const pages = [];
    let cur = [];
    let header = null;
    for (const b of (blocks || [])) {
      if (b.kind === 'page_break') {
        if (cur.length > 0) {
          pages.push({ blocks: cur, header });
          cur = [];
        }
        header = { title: b.title || 'Next Section', desc: b.desc || '' };
      } else {
        cur.push(b);
      }
    }
    if (cur.length > 0 || pages.length === 0) {
      pages.push({ blocks: cur, header });
    }
    return pages;
  };

  const addBlock = (kind, payload = {}, insertAtIndex = null) => {
    const uid = Math.random().toString(36).substr(2, 6);
    let newBlock = null;
    if (kind === 'question') {
      newBlock = {
        id: `q-${Date.now()}-${uid}`,
        kind: 'question',
        title: payload.title || '',
        type: payload.type || 'short_answer',
        required: !!payload.required,
        options: ['multiple_choice', 'checkboxes', 'dropdown'].includes(payload.type) ? ['Option 1'] : []
      };
      setActiveFieldId(newBlock.id);
    } else if (kind === 'module') {
      const modId = payload.moduleId || payload.id || 'AADHAAR_FACE';
      const mDef = availableModules.find(m => m.id === modId) || {
        id: modId,
        name: payload.name || 'Verification Module',
        desc: payload.desc || 'Automated verification check'
      };
      newBlock = {
        id: `mod-${Date.now()}-${uid}`,
        kind: 'module',
        moduleId: mDef.id,
        name: mDef.name,
        desc: mDef.desc,
        icon: mDef.id.includes('PAN') ? '🛡️' : mDef.id.includes('AADHAAR') ? '🆔' : mDef.id.includes('EYE') ? '👁️' : '👤'
      };
      setActiveFieldId(newBlock.id);
    } else if (kind === 'page_break') {
      newBlock = {
        id: `pb-${Date.now()}-${uid}`,
        kind: 'page_break',
        title: payload.title || 'Next Page Section',
        desc: payload.desc || 'Applicant will advance to the next page here.'
      };
      setActiveFieldId(newBlock.id);
    }
    if (!newBlock) return;

    setFlowBlocks(prev => {
      let targetIndex = insertAtIndex;
      if (targetIndex === null && activeFieldId) {
        const aIdx = prev.findIndex(b => b.id === activeFieldId);
        if (aIdx !== -1) targetIndex = aIdx + 1;
      }
      if (targetIndex !== null && targetIndex >= 0 && targetIndex <= prev.length) {
        const copy = [...prev];
        copy.splice(targetIndex, 0, newBlock);
        return copy;
      }
      return [...prev, newBlock];
    });
  };

  const updateBlock = (id, key, val) => {
    setFlowBlocks(prev => prev.map(b => {
      if (b.id !== id) return b;
      const updated = { ...b, [key]: val };
      if (key === 'type' && ['multiple_choice', 'checkboxes', 'dropdown'].includes(val) && (!b.options || b.options.length === 0)) {
        updated.options = ['Option 1'];
      }
      if (key === 'moduleId') {
        const mDef = availableModules.find(m => m.id === val);
        if (mDef) {
          updated.name = mDef.name;
          updated.desc = mDef.desc;
          updated.icon = mDef.id.includes('PAN') ? '🛡️' : mDef.id.includes('AADHAAR') ? '🆔' : mDef.id.includes('EYE') ? '👁️' : '👤';
        }
      }
      return updated;
    }));
  };

  const deleteBlock = (id) => {
    setFlowBlocks(prev => {
      const next = prev.filter(b => b.id !== id);
      return next.length > 0 ? next : [{ id: `q-${Date.now()}`, kind: 'question', title: 'Untitled Question', type: 'short_answer', required: false, options: [] }];
    });
  };

  const duplicateBlock = (id) => {
    const idx = flowBlocks.findIndex(b => b.id === id);
    if (idx === -1) return;
    const target = flowBlocks[idx];
    const uid = Math.random().toString(36).substr(2, 6);
    const copy = {
      ...target,
      id: `${target.kind.charAt(0)}-${Date.now()}-${uid}`,
      title: target.title ? `${target.title} (Copy)` : undefined,
      options: target.options ? [...target.options] : undefined
    };
    const updated = [...flowBlocks];
    updated.splice(idx + 1, 0, copy);
    setFlowBlocks(updated);
    if (copy.kind === 'question') setActiveFieldId(copy.id);
  };

  const addModuleToPipeline = (module) => {
    addBlock('module', module);
  };

  const removeModuleFromPipeline = (uniqueId) => {
    deleteBlock(uniqueId);
  };

  const moveModule = (fromIndex, toIndex) => {
    if (fromIndex === null || toIndex === null || fromIndex === toIndex) return;
    setFlowBlocks(prev => {
      if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) return prev;
      const updated = [...prev];
      const [moved] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, moved);
      return updated;
    });
  };

  // ── Drag & Drop (real DOM events via <div> so browser fires them correctly) ──
  //
  // dragOverIndex = insertion point (0..flowBlocks.length), not "hovered card index"
  //   inserting at 0 → before first card
  //   inserting at n → after last card
  //   top half of card i → insertAt = i  (before card i)
  //   bottom half of card i → insertAt = i+1 (after card i)

  const _onDragStart = (e, index) => {
    draggedIndexRef.current = index;
    dragOverIndexRef.current = null;
    setDraggedIndex(index);
    setDragOverIndex(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const _onDragOver = (e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    // Use currentTarget (the card div) for a stable bounding rect
    const rect = e.currentTarget.getBoundingClientRect();
    const insertAt = e.clientY < rect.top + rect.height / 2 ? index : index + 1;
    if (dragOverIndexRef.current !== insertAt) {
      dragOverIndexRef.current = insertAt;
      setDragOverIndex(insertAt);
    }
  };

  const _onDrop = (e, _index) => {
    e.preventDefault();
    const src = draggedIndexRef.current;
    const insertAt = dragOverIndexRef.current;
    draggedIndexRef.current = null;
    dragOverIndexRef.current = null;
    setDraggedIndex(null);
    setDragOverIndex(null);
    if (src !== null && insertAt !== null) {
      // Adjust destination: after removal of src, indices after src shift down by 1
      const dest = insertAt > src ? insertAt - 1 : insertAt;
      if (dest !== src) moveModule(src, dest);
    }
  };

  const _onDragEnd = () => {
    draggedIndexRef.current = null;
    dragOverIndexRef.current = null;
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  // Helper: should we render the drop indicator before card at `index`?
  const _showDropBefore = (index) =>
    draggedIndex !== null &&
    dragOverIndex === index &&
    dragOverIndex !== draggedIndex &&
    dragOverIndex !== draggedIndex + 1;

  // --- Form Fields Compatibility Helpers ---
  const addField = (type = 'short_answer', presetTitle = '') => {
    addBlock('question', { type, title: presetTitle });
  };

  const updateField = (id, key, val) => {
    updateBlock(id, key, val);
  };

  const deleteField = (id) => {
    deleteBlock(id);
  };

  const duplicateField = (id) => {
    duplicateBlock(id);
  };

  const addOption = (fieldId) => {
    setFlowBlocks(prev => prev.map(b => {
      if (b.id !== fieldId) return b;
      const opts = b.options || [];
      return { ...b, options: [...opts, `Option ${opts.length + 1}`] };
    }));
  };

  const updateOption = (fieldId, optIdx, val) => {
    setFlowBlocks(prev => prev.map(b => {
      if (b.id !== fieldId) return b;
      const opts = [...(b.options || [])];
      opts[optIdx] = val;
      return { ...b, options: opts };
    }));
  };

  const deleteOption = (fieldId, optIdx) => {
    setFlowBlocks(prev => prev.map(b => {
      if (b.id !== fieldId) return b;
      const opts = (b.options || []).filter((_, i) => i !== optIdx);
      return { ...b, options: opts.length > 0 ? opts : ['Option 1'] };
    }));
  };

  const generateLink = async () => {
    if (flowBlocks.length === 0) return;

    const moduleIds = flowBlocks.filter(b => b.kind === 'module').map(m => m.moduleId);
    const hasQuestions = flowBlocks.some(b => b.kind === 'question');
    const flowParts = hasQuestions ? ['FORM', ...moduleIds] : moduleIds;
    const flowParams = flowParts.length > 0 ? flowParts.join(',') : 'FORM,AADHAAR_FACE';
    const pid = currentPid || `FLOW-${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

    const isLocalhostHost = typeof window !== 'undefined' && window.location && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const rawOrigin = isLocalhostHost
      ? `${window.location.protocol}//${window.location.hostname}:5174`
      : (VERIFY_BASE_URL || ((typeof window !== 'undefined' && window.location && window.location.hostname && isDev)
        ? `${window.location.protocol}//${window.location.hostname}:5174`
        : (isDev ? 'http://localhost:5174' : '')));

    let cleanOrigin = rawOrigin;
    while (/\/+verify\.html\/?$/i.test(cleanOrigin)) {
      cleanOrigin = cleanOrigin.replace(/\/+verify\.html\/?$/i, '');
    }
    cleanOrigin = cleanOrigin.replace(/\/+$/, '');

    const effectiveApiBase = (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:' && API_BASE_URL.startsWith('http://localhost'))
      ? (cleanOrigin || API_BASE_URL)
      : (API_BASE_URL || cleanOrigin);

    let applicantToken = '';
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const headers = { 'Content-Type': 'application/json' };
      if (sessionData?.session?.access_token) {
        headers['Authorization'] = `Bearer ${sessionData.session.access_token}`;
      }

      const tokResp = await fetch(`${effectiveApiBase}/api/v1/auth/applicant_session`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ pid, flow: flowParams }),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(5000) : undefined
      });
      const tokData = await tokResp.json();
      if (tokData.applicant_token) {
        applicantToken = tokData.applicant_token;
      }
    } catch (e) {
      console.warn("Could not generate backend applicant session token:", e);
    }

    const tokenQuery = applicantToken ? `&applicant_token=${encodeURIComponent(applicantToken)}` : '';
    const link = `${cleanOrigin}/verify.html?flow=${encodeURIComponent(flowParams)}&pid=${pid}${tokenQuery}`;
    setLinkCopied(false);
    setGeneratedLink(link);
    setCurrentPid(pid);
    setPublishStep('ready');
    setModalVisible(true);

    const pages = partitionFlowBlocks(flowBlocks);
    const questionsList = flowBlocks.filter(b => b.kind === 'question');
    const modulesList = flowBlocks.filter(b => b.kind === 'module').map(m => m.name);
    const existingPipe = savedPipelines.find(p => p.pid === pid);
    const preservedStatus = existingPipe?.status || 'draft';

    const newPipelineObj = {
      pid: pid,
      name: formTitle || `Pipeline (${modulesList.join(', ')})`,
      form_title: formTitle || `Pipeline (${modulesList.join(', ')})`,
      description: formDescription,
      flowBlocks: flowBlocks,
      pages: pages,
      fields: questionsList,
      modules: modulesList,
      flowParams: flowParams,
      link: link,
      status: preservedStatus,
      created_at: existingPipe?.created_at || new Date().toISOString().split('T')[0],
      themeColor: '#008080',
    };

    // Store form fields & flowBlocks in localStorage for applicant runner
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem(`verifyyy_form_data_${pid}`, JSON.stringify({
          title: formTitle,
          description: formDescription,
          flowBlocks: flowBlocks,
          pages: pages,
          fields: questionsList
        }));
      }
    } catch (e) {}

    // Cache pipeline on backend for cross-origin applicant runner access
    try {
      fetch(`${effectiveApiBase}/api/v1/pipeline/${pid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPipelineObj)
      }).catch(() => {});
    } catch (e) {}

    // Persist form creation to authoritative `public.forms` table
    try {
      const { data: savedFormRows, error: formErr } = await supabase.from('forms').upsert({
        pid: pid,
        title: formTitle || 'Untitled form',
        description: formDescription || '',
        flow_params: flowParams,
        fields: questionsList,
        flow_blocks: flowBlocks,
        pages: pages,
        modules: modulesList,
        share_link: link,
        status: preservedStatus,
        theme_color: '#008080',
        updated_at: new Date().toISOString()
      }, { onConflict: 'pid' }).select('id');
      if (formErr) {
        console.warn("Supabase forms upsert warning:", formErr.message);
        showActionToast(`⚠️ Could not save form to database: ${formErr.message}`);
      }
      if (savedFormRows && savedFormRows[0]?.id) {
        newPipelineObj.id = savedFormRows[0].id;
      }
    } catch (fErr) {
      console.warn("Could not save form to Supabase forms table:", fErr);
    }

    setSavedPipelines(prev => {
      const exists = prev.some(p => p.pid === pid);
      return exists
        ? prev.map(p => p.pid === pid ? { ...newPipelineObj, status: p.status || 'draft' } : p)
        : [newPipelineObj, ...prev];
    });

    setStats(prev => {
      const updated = {
        ...prev,
        pipelines_built: prev.pipelines_built + 1,
        links_generated: prev.links_generated + 1
      };
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          localStorage.setItem('verifyyy_admin_stats', JSON.stringify(updated));
        }
      } catch (e) {}
      return updated;
    });
  };

  const openGeneratedLink = (targetUrl) => {
    let url = targetUrl || generatedLink;
    if (url && typeof url === 'string') {
      url = url.replace(/\/verify\.html\/+verify\.html/g, '/verify.html');
    }
    if (typeof window !== 'undefined' && window.open) {
      window.open(url, '_blank');
    }
  };

  const runLocalAiVerification = async () => {
    if (!selectedReview) return;
    setIsAiRunning(true);
    setAiResult(null);
    setAiError(null);

    try {
      const imageProofFallback = (selectedReview.uploaded_proofs || []).find(
        p => p.kind !== 'module_selfie' && p.dataUrl && (!p.mimeType || p.mimeType.startsWith('image/'))
      )?.dataUrl;
      const docImg = selectedReview.extracted_face_url || imageProofFallback || selectedReview.rawRow?.metadata?.document_image;
      const selfieProofFallback = (selectedReview.uploaded_proofs || []).find(
        p => p.kind === 'module_selfie' && p.dataUrl
      )?.dataUrl;
      const selfieImg = selectedReview.live_holder_face_url || selfieProofFallback || selectedReview.rawRow?.metadata?.selfie_image;

      if (!docImg) {
        throw new Error("No attached image proof found for OCR inspection.");
      }

      // Convert docImg (Data URL or HTTP URL) to Blob
      let blob;
      let fileExt = 'jpg';
      if (docImg.startsWith('data:')) {
        const arr = docImg.split(',');
        const mime = (arr[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
        if (mime.includes('png')) fileExt = 'png';
        const bstr = atob(arr[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
          u8arr[n] = bstr.charCodeAt(n);
        }
        blob = new Blob([u8arr], { type: mime });
      } else {
        const res = await fetch(docImg);
        blob = await res.blob();
        if (blob?.type?.includes('png')) fileExt = 'png';
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      const authHeaders = accessToken ? { 'Authorization': `Bearer ${accessToken}` } : {};

      const formData = new FormData();
      formData.append('file', blob, `doc_image.${fileExt}`);
      const upperDoc = String(selectedReview.doc_type || '').toUpperCase();
      if (['AADHAAR', 'PAN', 'DL', 'VOTER_ID'].includes(upperDoc)) {
        formData.append('document_type', upperDoc);
      }
      if (selectedReview?.session_id) {
        formData.append('submission_session_id', selectedReview.session_id);
      }

      // Call local AI OCR engine on port 5001
      const ocrResp = await fetch(`${API_BASE_URL}/api/v1/ocr`, {
        method: 'POST',
        headers: authHeaders,
        body: formData
      });
      const ocrData = await ocrResp.json();
      if (!ocrResp.ok) {
        throw new Error(ocrData.error || ocrData.message || 'Local OCR failed to parse document');
      }

      const fields = ocrData.parsed_fields || {};
      const extractedFaceFilename = ocrData.face_image_url ? ocrData.face_image_url.split('/').pop() : null;

      // Call local Live Face verification on port 5001 if selfie exists
      let faceMatchData = null;
      if (selfieImg) {
        const livePayload = {
          image: selfieImg,
          session_id: ocrData.session_id,
          submission_session_id: selectedReview?.session_id || undefined,
          step1_face: extractedFaceFilename,
          skip_ocr: true
        };
        const liveResp = await fetch(`${API_BASE_URL}/api/v1/live_verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(livePayload)
        });
        faceMatchData = await liveResp.json();
        if (!liveResp.ok) {
          throw new Error(faceMatchData.error || faceMatchData.message || 'Local face match failed');
        }
      }

      const hasSelfieRun = Boolean(faceMatchData);
      const isVerified = hasSelfieRun
        ? Boolean(faceMatchData.face_match || (faceMatchData.step3_face_matches && faceMatchData.step3_face_matches[0]?.verified))
        : null;
      const matchScore = hasSelfieRun
        ? (faceMatchData?.step3_face_matches?.[0]?.similarity_score || (isVerified ? 0.94 : 0.42))
        : null;

      const livenessResult = hasSelfieRun ? Boolean(faceMatchData?.step41_complete ?? true) : null;
      const detectedTypeLabel = fields.document_type || (['AADHAAR', 'PAN', 'DL', 'VOTER_ID'].includes(upperDoc) ? upperDoc : 'OCR_DOCUMENT');
      const dbDocType = fields.document_type || (['AADHAAR', 'PAN', 'DL', 'VOTER_ID'].includes(upperDoc) ? upperDoc : null);
      const resultObj = {
        ocrFields: fields,
        rawText: Array.isArray(ocrData.raw_text) ? ocrData.raw_text : [],
        ocrConfidence: ocrData.ocr_confidence ?? null,
        docType: detectedTypeLabel,
        faceMatchVerified: isVerified,
        similarityScore: matchScore !== null ? `${Math.round(matchScore * 100)}%` : null,
        livenessPassed: livenessResult,
        extractedFaceUrl: ocrData.face_image_url ? `${API_BASE_URL}${ocrData.face_image_url}` : null
      };
      setAiResult(resultObj);

      const extractedIdNum = fields.aadhaar_number || fields.pan_number || fields.id_number || fields.dl_number || null;
      const applyUpdatedReview = (item) => (
        item.session_id === selectedReview.session_id
          ? {
              ...item,
              doc_type: String(dbDocType || item.doc_type || 'FORM').toUpperCase(),
              id_number: extractedIdNum || item.id_number,
              matched: hasSelfieRun ? Boolean(isVerified) : item.matched,
              pipeline_results: resultObj
            }
          : item
      );
      setSelectedReview(prev => prev ? applyUpdatedReview(prev) : prev);
      setReviewQueue(prev => prev.map(applyUpdatedReview));
      setRecentVerifications(prev => prev.map(applyUpdatedReview));

      // Persist AI extraction & biometric scores back to `public.form_submissions`
      // Preserve null for biometric/liveness columns when this form has no live selfie step
      if (selectedReview?.session_id) {
        try {
          const aiUpdatePayload = {
            id_number: extractedIdNum || undefined,
            ocr_confidence: ocrData.ocr_confidence ?? null,
            face_match_verified: hasSelfieRun ? Boolean(isVerified) : null,
            liveness_verified: livenessResult,
            ai_results: resultObj,
            processed_by: 'local-admin-ai',
            processed_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          };
          if (dbDocType) {
            aiUpdatePayload.document_type = dbDocType;
          }
          await supabase.from('form_submissions').update(aiUpdatePayload).eq('session_id', selectedReview.session_id);
        } catch (aiDbErr) {
          console.warn("Could not save AI verification result to form_submissions:", aiDbErr);
        }
      }

    } catch (err) {
      console.error("Local AI Verification Error:", err);
      setAiError(err.message || 'Local AI engine could not be reached.');
    } finally {
      setIsAiRunning(false);
    }
  };

  const handleReviewAction = async (action, item) => {
    const target = item || selectedReview;
    if (!target) return;

    setRecentVerifications(prev => prev.map(v => v.id === target.id ? { ...v, status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED', matched: action === 'APPROVE' } : v));
    setReviewQueue(prev => prev.filter(v => v.id !== target.id));
    setReviewModalVisible(false);
    setSelectedReview(null);
    setAiResult(null);
    setAiError(null);

    // Update local cache
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const local = JSON.parse(localStorage.getItem('verifyyy_local_submissions') || '[]');
        const updated = local.map(s => s.session_id === target.session_id ? {
          ...s,
          overall_status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          face_match_verified: action === 'APPROVE'
        } : s);
        localStorage.setItem('verifyyy_local_submissions', JSON.stringify(updated));
      }
    } catch (e) {}

    // Persist review decision directly to `public.form_submissions`
    try {
      if (target.session_id) {
        const hasBiometricStep = Boolean(
          target.has_selfie_module ||
          target.live_holder_face_url ||
          (target.pipeline_results && target.pipeline_results.faceMatchVerified !== null && target.pipeline_results.faceMatchVerified !== undefined)
        );
        const reviewPatch = {
          overall_status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          reviewed_by: currentUser?.id || null,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        if (hasBiometricStep) {
          reviewPatch.face_match_verified = action === 'APPROVE';
        }
        const { error: revErr } = await supabase.from('form_submissions').update(reviewPatch).eq('session_id', target.session_id);
        if (revErr) console.warn("Could not update form_submissions review status:", revErr.message);
      }
    } catch (e) {
      console.warn("Could not update review status in Supabase:", e);
    }
  };

  const handleCreateBlankForm = () => {
    setCurrentPid(null);
    setPublishStep('ready');
    setFormTitle('Untitled form');
    setFormDescription('Please provide your identity information and complete verification steps below.');
    const demoBlocks = [
      {
        id: `q-${Date.now()}-1`,
        kind: 'question',
        title: 'Full Legal Name',
        type: 'short_answer',
        required: true,
        options: []
      },
      {
        id: `q-${Date.now()}-2`,
        kind: 'question',
        title: 'Work Email Address',
        type: 'short_answer',
        required: true,
        options: []
      },
      {
        id: `mod-${Date.now()}-1`,
        kind: 'module',
        moduleId: 'AADHAAR_FACE',
        name: 'Aadhaar & Face Verification',
        desc: 'Combined Aadhaar Document OCR + Live Face Match & Liveness',
        icon: '🆔'
      }
    ];
    setFlowBlocks(demoBlocks);
    setActiveFieldId(demoBlocks[0].id);
    setActiveTab('builder');
  };

  const handleLoadTemplate = (moduleIds) => {
    setCurrentPid(null);
    setPublishStep('ready');
    const mods = moduleIds.map(id => {
      const m = availableModules.find(item => item.id === id);
      return m ? {
        id: `mod-${Date.now()}-${m.id}`,
        kind: 'module',
        moduleId: m.id,
        name: m.name,
        desc: m.desc,
        icon: m.id.includes('PAN') ? '🛡️' : m.id.includes('AADHAAR') ? '🆔' : m.id.includes('EYE') ? '👁️' : '👤'
      } : null;
    }).filter(Boolean);

    setFormTitle(mods[0]?.name || 'Verification Form');
    setFormDescription('Please provide your identity information and complete verification steps below.');

    const templateBlocks = [
      {
        id: `q-${Date.now()}-1`,
        kind: 'question',
        title: 'Full Legal Name',
        type: 'short_answer',
        required: true,
        options: []
      },
      {
        id: `q-${Date.now()}-2`,
        kind: 'question',
        title: 'Work Email Address',
        type: 'short_answer',
        required: true,
        options: []
      },
      {
        id: `q-${Date.now()}-3`,
        kind: 'question',
        title: 'Date of Birth',
        type: 'date',
        required: true,
        options: []
      },
      ...mods
    ];
    setFlowBlocks(templateBlocks);
    setActiveFieldId(templateBlocks[0].id);
    setActiveTab('builder');
  };

  const handleEditPipeline = (p) => {
    if (!p) return;
    setCurrentPid(p.pid);
    setPublishStep(p.status === 'published' ? 'published' : 'ready');
    setFormTitle(p.name || 'Untitled form');
    setFormDescription(p.description || '');

    if (p.flowBlocks && Array.isArray(p.flowBlocks) && p.flowBlocks.length > 0) {
      setFlowBlocks(p.flowBlocks);
      const firstQ = p.flowBlocks.find(b => b.kind === 'question');
      if (firstQ) setActiveFieldId(firstQ.id);
    } else {
      const reconstructedBlocks = [];
      if (p.fields && Array.isArray(p.fields)) {
        p.fields.forEach(f => reconstructedBlocks.push({ ...f, kind: 'question' }));
      }
      const ids = p.flowParams ? p.flowParams.split(',').filter(x => x !== 'FORM') : [];
      ids.forEach(id => {
        const m = availableModules.find(item => item.id === id);
        if (m) {
          reconstructedBlocks.push({
            id: `mod-${Date.now()}-${m.id}`,
            kind: 'module',
            moduleId: m.id,
            name: m.name,
            desc: m.desc,
            icon: m.id.includes('PAN') ? '🛡️' : m.id.includes('AADHAAR') ? '🆔' : m.id.includes('EYE') ? '👁️' : '👤'
          });
        }
      });
      if (reconstructedBlocks.length === 0) {
        reconstructedBlocks.push(
          { id: `q-${Date.now()}-1`, kind: 'question', title: 'Full Legal Name', type: 'short_answer', required: true, options: [] },
          { id: `q-${Date.now()}-2`, kind: 'question', title: 'Work Email Address', type: 'short_answer', required: true, options: [] }
        );
      }
      setFlowBlocks(reconstructedBlocks);
      const firstQ = reconstructedBlocks.find(b => b.kind === 'question');
      if (firstQ) setActiveFieldId(firstQ.id);
    }
    setActiveTab('builder');
  };

  const handleOpenManualReviewForPipeline = (p) => {
    setPipelineDetailVisible(false);
    if (!p) {
      setReviewFolderFilter('all');
      setReviewNotice('');
      setActiveTab('review');
      fetchSupabaseData();
      return;
    }
    const pid = p.pid;
    const matches = reviewQueue.filter(v => (
      v.pipeline_id === pid ||
      v.session_id?.includes(pid) ||
      v.rawRow?.metadata?.pipelineId === pid ||
      v.rawRow?.metadata?.pid === pid ||
      (p.name && p.name !== 'Untitled form' && v.form_title === p.name)
    ));

    if (matches.length > 0) {
      setReviewFolderFilter(pid);
      setReviewNotice('');
    } else {
      setReviewFolderFilter('all');
      setReviewNotice(`No submissions inside "${p.name || p.pid}" yet — showing all ${reviewQueue.length} pending verification(s) across your forms.`);
    }
    setActiveTab('review');
    fetchSupabaseData();
  };

  const exportSubmissionsToSheets = (pipeline, specificSubmissions) => {
    if (!pipeline) return;
    const pid = pipeline.pid;
    const targetSubs = specificSubmissions || recentVerifications.filter(v => {
      return (
        v.pipeline_id === pid ||
        v.session_id?.includes(pid) ||
        v.rawRow?.metadata?.pipelineId === pid ||
        v.rawRow?.session_id?.includes(pid)
      );
    });

    if (!targetSubs || targetSubs.length === 0) {
      alert(`No submissions found for "${pipeline.name || pipeline.pid}" to export.\n\nOnce candidates submit responses through this form link, you can download them as a spreadsheet.`);
      return;
    }

    // 1. Gather all custom question keys in order
    const questionKeys = [];
    const questionKeySet = new Set();

    // From configured flowBlocks / fields if present
    const formQuestions = (pipeline.flowBlocks || []).filter(b => b.kind === 'question');
    formQuestions.forEach(q => {
      const qTitle = q.title || `Question ${q.id}`;
      if (!questionKeySet.has(qTitle)) {
        questionKeySet.add(qTitle);
        questionKeys.push(qTitle);
      }
    });

    // Also check submissions for any additional question keys answered
    targetSubs.forEach(s => {
      const answers = s.answers || s.rawRow?.metadata?.answers || {};
      Object.keys(answers).forEach(k => {
        if (!String(k).startsWith('__') && !questionKeySet.has(k)) {
          questionKeySet.add(k);
          questionKeys.push(k);
        }
      });
    });

    // 2. Define standard columns
    const standardHeaders = [
      'Submission ID',
      'Session ID',
      'Submitted Date',
      'Candidate Name',
      'Verification Status',
      'Document Type',
      'Document / ID #',
      'Name on Document (OCR)',
      'Date of Birth (OCR)',
      'Face Match Verified',
      'Biometric Match Confidence',
      'Liveness Status'
    ];

    const allHeaders = [
      ...standardHeaders,
      ...questionKeys,
      'Document Photo Attached',
      'Selfie Photo Captured'
    ];

    // Helper to safely format cell values for CSV (RFC 4180)
    const formatCsvCell = (val) => {
      if (val === null || val === undefined) return '""';
      let str = typeof val === 'object' ? (Array.isArray(val) ? val.join('; ') : JSON.stringify(val)) : String(val);
      str = str.replace(/[\r\n]+/g, ' ');
      str = str.replace(/"/g, '""');
      return `"${str}"`;
    };

    // 3. Build CSV Rows
    const rows = targetSubs.map((s, idx) => {
      const answers = s.answers || s.rawRow?.metadata?.answers || {};
      const aiResults = s.pipeline_results || s.rawRow?.metadata?.ai_results || {};
      const ocrFields = aiResults.ocrFields || s.rawRow?.metadata?.ocr_fields || {};

      const subId = s.id || `SUB-${idx + 1}`;
      const sessId = s.session_id || s.rawRow?.session_id || '';
      const dateStr = s.date || (s.rawRow?.created_at ? new Date(s.rawRow.created_at).toLocaleString() : '');
      const candidateName = s.user || s.rawRow?.extracted_name || '';
      const status = s.status || s.rawRow?.overall_status || 'PENDING';
      const docType = s.doc_type || s.rawRow?.document_type || 'ID';
      const idNum = s.id_number || ocrFields.id_number || ocrFields.pan_number || ocrFields.aadhaar_number || s.rawRow?.id_number || 'N/A';
      const ocrName = ocrFields.name || s.rawRow?.extracted_name || '';
      const ocrDob = ocrFields.dob || s.rawRow?.dob || '';

      const isMatched = s.matched || s.rawRow?.face_match_verified || (status === 'APPROVED');
      const faceMatchStr = isMatched ? 'VERIFIED' : (status === 'REJECTED' ? 'UNMATCHED' : 'PENDING REVIEW');
      const confidence = aiResults.similarityScore || (isMatched ? '95%' : (s.rawRow?.face_match_distance ? `${Math.round((1 - s.rawRow.face_match_distance) * 100)}%` : '—'));
      const liveness = aiResults.livenessPassed !== undefined ? (aiResults.livenessPassed ? 'PASSED' : 'FAILED') : (s.rawRow?.liveness_verified ? 'PASSED' : '—');

      const hasDocProof = Boolean(
        s.extracted_face_url ||
        s.rawRow?.metadata?.document_image ||
        s.rawRow?.extracted_face_url ||
        (s.uploaded_proofs && s.uploaded_proofs.some(p => p.kind !== 'module_selfie'))
      );
      const hasSelfieProof = Boolean(s.live_holder_face_url || s.rawRow?.metadata?.selfie_image || s.rawRow?.live_holder_face_url);
      const docAttached = hasDocProof ? 'YES' : 'NO';
      const selfieCaptured = hasSelfieProof ? 'YES' : (s.has_selfie_module ? 'NO' : 'N/A');

      const questionValues = questionKeys.map(k => answers[k] ?? '');

      return [
        formatCsvCell(subId),
        formatCsvCell(sessId),
        formatCsvCell(dateStr),
        formatCsvCell(candidateName),
        formatCsvCell(status),
        formatCsvCell(docType),
        formatCsvCell(idNum),
        formatCsvCell(ocrName),
        formatCsvCell(ocrDob),
        formatCsvCell(faceMatchStr),
        formatCsvCell(confidence),
        formatCsvCell(liveness),
        ...questionValues.map(v => formatCsvCell(v)),
        formatCsvCell(docAttached),
        formatCsvCell(selfieCaptured)
      ].join(',');
    });

    const csvHeaderLine = allHeaders.map(h => formatCsvCell(h)).join(',');
    // Prepend UTF-8 BOM (\uFEFF) for Microsoft Excel and Google Sheets automatic UTF-8 decoding
    const csvContent = '\uFEFF' + [csvHeaderLine, ...rows].join('\r\n');

    try {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const cleanName = (pipeline.name || pipeline.pid || 'form').replace(/[^a-zA-Z0-9_-]/g, '_');
      const nowStr = new Date().toISOString().split('T')[0];
      link.setAttribute('href', url);
      link.setAttribute('download', `verifyyy_submissions_${cleanName}_${pipeline.pid}_${nowStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 500);
      showActionToast(`📊 Exported ${targetSubs.length} submission(s) for "${pipeline.name || pipeline.pid}".`);
    } catch (e) {
      console.error('Export CSV error:', e);
      alert('Could not trigger download: ' + e.message);
    }
  };

  const handleDeletePipeline = async (pidToDelete) => {
    if (!pidToDelete) return;
    setActiveMenuPid(null);

    // 1. Delete from authoritative `public.forms` table (cascades to `public.form_submissions`)
    try {
      const { error: formsDelErr } = await supabase.from('forms').delete().eq('pid', pidToDelete);
      if (formsDelErr) {
        showActionToast(`⚠️ Delete failed: ${formsDelErr.message}`);
        return;
      }
    } catch (e) {
      showActionToast(`⚠️ Delete failed: ${e.message || 'Network error'}`);
      return;
    }

    // 2. Remove cached config from localStorage & backend cache
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.removeItem(`verifyyy_form_data_${pidToDelete}`);
      }
    } catch (e) {}

    try {
      const apiBase = API_BASE_URL || 'http://localhost:5001';
      fetch(`${apiBase}/api/v1/pipeline/${encodeURIComponent(pidToDelete)}`, { method: 'DELETE' }).catch(() => {});
    } catch (e) {}

    // 3. Synchronize UI state with database
    setSavedPipelines(prev => prev.filter(item => item.pid !== pidToDelete));
    setRecentVerifications(prev => prev.filter(v => v.pipeline_id !== pidToDelete && v.pid !== pidToDelete));
    setReviewQueue(prev => prev.filter(v => v.pipeline_id !== pidToDelete));
    if (selectedPipeline?.pid === pidToDelete) {
      setSelectedPipeline(null);
      setPipelineDetailVisible(false);
    }
    if (currentPid === pidToDelete) {
      setCurrentPid(null);
    }
    showActionToast(`🗑️ Deleted pipeline #${pidToDelete} permanently.`);
  };

  const formatFormDate = (raw) => {
    if (!raw) return 'Recently';
    let clean = String(raw).replace(/^Opened\s+/i, '').trim();
    const d = new Date(clean);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
    return clean;
  };

  const getSubmissionsForPipeline = (p) => {
    if (!p) return [];
    const pid = p.pid;
    return recentVerifications.filter(v => {
      return (
        (p.id && v.form_id === p.id) ||
        v.pipeline_id === pid ||
        v.pid === pid ||
        (v.session_id && pid && v.session_id.includes(pid)) ||
        (v.rawRow?.metadata?.pipelineId === pid) ||
        (v.rawRow?.metadata?.pipeline_id === pid) ||
        (v.rawRow?.metadata?.pid === pid) ||
        (p.name && p.name !== 'Untitled form' && v.rawRow?.metadata?.form_title && v.rawRow.metadata.form_title === p.name)
      );
    });
  };

  // --- Render 1: Dashboard (Zudoc Identity & eKYC Studio) ---
  const renderDashboard = () => {
    const liveCount = savedPipelines.filter(p => p.status === 'published').length;
    const draftCount = savedPipelines.length - liveCount;
    const totalSubmissions = recentVerifications.length;

    // 1. Filter pipelines based on search and status
    let filteredPipelines = savedPipelines.filter(p => {
      if (statusFilter !== 'all') {
        const isPub = p.status === 'published';
        if (statusFilter === 'published' && !isPub) return false;
        if (statusFilter === 'draft' && isPub) return false;
      }
      if (!formSearchQuery.trim()) return true;
      const q = formSearchQuery.toLowerCase();
      const name = (p.name || '').toLowerCase();
      const pid = (p.pid || '').toLowerCase();
      return name.includes(q) || pid.includes(q);
    });

    // 2. Sort pipelines
    if (sortOrder === 'az') {
      filteredPipelines = [...filteredPipelines].sort((a, b) => (a.name || a.pid).localeCompare(b.name || b.pid));
    } else if (sortOrder === 'za') {
      filteredPipelines = [...filteredPipelines].sort((a, b) => (b.name || b.pid).localeCompare(a.name || a.pid));
    }

    return (
      <View style={styles.zudocDashboardRoot}>
        {/* 1. TOP HEADER BAR: Page Title & Primary Actions */}
        <View style={styles.zdTopHeaderBar}>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <View style={styles.zdPulseDot} />
              <Text style={styles.zdHeaderOverline}>ENTERPRISE VERIFICATION STUDIO</Text>
            </View>
            <Text style={styles.zdHeaderTitle}>Identity Verification Studio</Text>
            <Text style={styles.zdHeaderDescription}>
              Build automated eKYC pipelines, configure custom questions, and track candidate onboarding compliance.
            </Text>
          </View>

          <View style={styles.zdHeaderActionGroup}>
            <TouchableOpacity
              style={styles.zdSecondaryActionBtn}
              onPress={fetchSupabaseData}
            >
              <Text style={styles.zdSecondaryActionBtnText}>
                {refreshingData ? 'Syncing...' : 'Refresh ⟳'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.zdSecondaryActionBtn}
              onPress={() => setActiveTab('links')}
            >
              <Text style={styles.zdSecondaryActionBtnText}>Manage Form Links 🔗</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.zdPrimaryActionBtn}
              activeOpacity={0.88}
              testID="blank-form-btn"
              onPress={handleCreateBlankForm}
            >
              <Text style={{ fontSize: 16, color: '#ffffff', fontWeight: '800', marginRight: 6 }}>+</Text>
              <Text style={styles.zdPrimaryActionBtnText}>Create Verification Form</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 2. EXECUTIVE METRICS KPI BAR (4 equal SaaS cards) */}
        <View style={styles.zdMetricsRow}>
          <View style={styles.zdMetricCard}>
            <View style={styles.zdMetricCardTop}>
              <Text style={styles.zdMetricCardLabel}>TOTAL PIPELINES</Text>
              <View style={[styles.zdMetricIconBox, { backgroundColor: 'rgba(0, 128, 128, 0.08)' }]}>
                <Text style={{ fontSize: 14 }}>📋</Text>
              </View>
            </View>
            <Text style={styles.zdMetricCardValue}>{savedPipelines.length}</Text>
            <Text style={styles.zdMetricCardSub}>Configured eKYC journeys</Text>
          </View>

          <View style={styles.zdMetricCard}>
            <View style={styles.zdMetricCardTop}>
              <Text style={styles.zdMetricCardLabel}>LIVE & ACTIVE</Text>
              <View style={[styles.zdMetricIconBox, { backgroundColor: '#ecfdf5' }]}>
                <Text style={{ fontSize: 14 }}>🟢</Text>
              </View>
            </View>
            <Text style={[styles.zdMetricCardValue, { color: '#059669' }]}>{liveCount}</Text>
            <Text style={styles.zdMetricCardSub}>Accepting applicant entries</Text>
          </View>

          <View style={styles.zdMetricCard}>
            <View style={styles.zdMetricCardTop}>
              <Text style={styles.zdMetricCardLabel}>SUBMISSIONS RECEIVED</Text>
              <View style={[styles.zdMetricIconBox, { backgroundColor: 'rgba(0, 128, 128, 0.08)' }]}>
                <Text style={{ fontSize: 14 }}>👥</Text>
              </View>
            </View>
            <Text style={[styles.zdMetricCardValue, { color: '#008080' }]}>{totalSubmissions}</Text>
            <Text style={styles.zdMetricCardSub}>Total completed forms</Text>
          </View>

          <View style={styles.zdMetricCard}>
            <View style={styles.zdMetricCardTop}>
              <Text style={styles.zdMetricCardLabel}>MANUAL REVIEWS</Text>
              <View style={[styles.zdMetricIconBox, { backgroundColor: reviewQueue.length > 0 ? '#fffbeb' : '#f8fafc' }]}>
                <Text style={{ fontSize: 14 }}>⚖️</Text>
              </View>
            </View>
            <Text style={[styles.zdMetricCardValue, { color: reviewQueue.length > 0 ? '#d97706' : '#64748b' }]}>
              {reviewQueue.length}
            </Text>
            <Text style={styles.zdMetricCardSub}>Awaiting compliance audit</Text>
          </View>
        </View>

        {/* 3. VERIFICATION PIPELINES DIRECTORY */}
        <View style={styles.zdPanelCard}>
          {/* Controls Bar: Search, Status Filters, Sort, View Toggle */}
          <View style={styles.zdDirectoryToolbar}>
            {/* Left: Status Filter Tabs */}
            <View style={styles.zdFilterTabsGroup}>
              <TouchableOpacity
                style={[styles.zdFilterTab, statusFilter === 'all' && styles.zdFilterTabActive]}
                onPress={() => setStatusFilter('all')}
              >
                <Text style={[styles.zdFilterTabText, statusFilter === 'all' && styles.zdFilterTabTextActive]}>
                  All ({savedPipelines.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.zdFilterTab, statusFilter === 'published' && styles.zdFilterTabActive]}
                onPress={() => setStatusFilter('published')}
              >
                <Text style={[styles.zdFilterTabText, statusFilter === 'published' && styles.zdFilterTabTextActive]}>
                  Active ({liveCount})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.zdFilterTab, statusFilter === 'draft' && styles.zdFilterTabActive]}
                onPress={() => setStatusFilter('draft')}
              >
                <Text style={[styles.zdFilterTabText, statusFilter === 'draft' && styles.zdFilterTabTextActive]}>
                  Drafts ({draftCount})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Center: Search Input */}
            <View style={styles.zdDirectorySearchWrap}>
              <Text style={{ fontSize: 14, color: '#94a3b8', marginRight: 8 }}>🔍</Text>
              <TextInput
                style={styles.zdDirectorySearchInput}
                placeholder="Search forms by name or PID..."
                placeholderTextColor="#94a3b8"
                value={formSearchQuery}
                onChangeText={setFormSearchQuery}
              />
              {formSearchQuery ? (
                <TouchableOpacity onPress={() => setFormSearchQuery('')}>
                  <Text style={{ fontSize: 13, color: '#94a3b8', paddingHorizontal: 6 }}>✕</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Right: Sort & View Toggle */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setSortOrder(prev => prev === 'newest' ? 'az' : prev === 'az' ? 'za' : 'newest')}
                style={styles.zdSortButton}
              >
                <Text style={styles.zdSortButtonText}>
                  {sortOrder === 'az' ? 'Sort: A-Z' : sortOrder === 'za' ? 'Sort: Z-A' : 'Sort: Newest'}
                </Text>
              </TouchableOpacity>

              <View style={styles.zdViewToggle}>
                <TouchableOpacity
                  onPress={() => setViewMode('grid')}
                  style={[styles.zdViewBtn, viewMode === 'grid' && styles.zdViewBtnActive]}
                >
                  <Text style={{ fontSize: 13, color: viewMode === 'grid' ? '#008080' : '#64748b', fontWeight: '700' }}>▦ Grid</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setViewMode('list')}
                  style={[styles.zdViewBtn, viewMode === 'list' && styles.zdViewBtnActive]}
                >
                  <Text style={{ fontSize: 13, color: viewMode === 'list' ? '#008080' : '#64748b', fontWeight: '700' }}>☰ Table</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Active Search Notification */}
          {formSearchQuery.trim() !== '' && (
            <View style={styles.zdSearchTagRow}>
              <Text style={{ fontSize: 13, color: '#64748b' }}>
                Showing {filteredPipelines.length} results matching <Text style={{ fontWeight: '700', color: '#0f172a' }}>"{formSearchQuery}"</Text>
              </Text>
              <TouchableOpacity onPress={() => setFormSearchQuery('')}>
                <Text style={{ fontSize: 12, color: '#008080', fontWeight: '700' }}>Clear Search ✕</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* GRID VIEW */}
          {viewMode === 'grid' && (
            <View style={styles.zdCardGridContainer}>
              {filteredPipelines.map((p, idx) => {
                const isMenuOpen = activeMenuPid === p.pid;
                const subs = getSubmissionsForPipeline(p);
                const subCount = subs.length;
                const isLive = p.status === 'published';
                const formattedDate = formatFormDate(p.created_at);
                const moduleList = Array.isArray(p.modules) ? p.modules : [];

                return (
                  <View 
                    key={p.pid || idx} 
                    style={[styles.zdEnterpriseCard, isMenuOpen && { zIndex: 100001 }]}
                  >
                    {/* Top Status Stripe */}
                    <View style={[styles.zdCardStripe, { backgroundColor: isLive ? '#008080' : '#f59e0b' }]} />

                    <View style={[styles.zdCardInner, isMenuOpen && { zIndex: 100001 }]}>
                      {/* Top Header: Title + Status Pill */}
                      <View style={styles.zdCardTopRow}>
                        <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                          <Text style={styles.zdCardHeading} numberOfLines={1}>
                            {p.name || p.pid || 'Untitled form'}
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                            <Text style={styles.zdCardPidText}>#{p.pid || 'draft'}</Text>
                            <Text style={{ fontSize: 11, color: '#cbd5e1' }}>•</Text>
                            <Text style={styles.zdCardDateText}>{formattedDate}</Text>
                          </View>
                        </View>

                        <View style={[styles.zdPillBadge, { backgroundColor: isLive ? '#ecfdf5' : '#fffbeb', borderColor: isLive ? '#bbf7d0' : '#fde68a' }]}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: isLive ? '#16a34a' : '#d97706', marginRight: 5 }} />
                          <Text style={[styles.zdPillBadgeText, { color: isLive ? '#15803d' : '#b45309' }]}>
                            {isLive ? 'Active' : 'Draft'}
                          </Text>
                        </View>
                      </View>

                      {/* Submission Counter Bar */}
                      <TouchableOpacity
                        style={styles.zdSubmissionBanner}
                        onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ fontSize: 13 }}>📊</Text>
                          <Text style={styles.zdSubmissionBannerText}>
                            <Text style={{ fontWeight: '800', color: '#008080' }}>{subCount}</Text> {subCount === 1 ? 'Applicant Response' : 'Applicant Responses'}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 11, color: '#008080', fontWeight: '700' }}>Inspect →</Text>
                      </TouchableOpacity>

                      {/* Clean Professional Footer: 2 Buttons + 1 Menu */}
                      <View style={styles.zdCardFooterActions}>
                        <TouchableOpacity
                          style={styles.zdCardSecondaryBtn}
                          onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}
                        >
                          <Text style={styles.zdCardSecondaryBtnText}>Manage Form</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.zdCardPrimaryBtn}
                          onPress={() => openGeneratedLink(p.link)}
                        >
                          <Text style={styles.zdCardPrimaryBtnText}>Launch Flow ↗</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.zdCardMoreBtn, isMenuOpen && styles.zdCardMoreBtnActive]}
                          activeOpacity={0.7}
                          onPress={() => setActiveMenuPid(isMenuOpen ? null : p.pid)}
                        >
                          <Text style={[styles.zdCardMoreBtnText, isMenuOpen && styles.zdCardMoreBtnTextActive]}>•••</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Professional Overflow Dropdown */}
                      {isMenuOpen && (
                        <>
                          <TouchableOpacity
                            style={styles.zdMenuBackdrop}
                            activeOpacity={1}
                            onPress={() => setActiveMenuPid(null)}
                          />
                          <View style={styles.zdMenuDropdown}>
                            <View style={styles.zdMenuHeader}>
                              <Text style={styles.zdMenuHeaderText}>FORM ACTIONS</Text>
                              <Text style={styles.zdMenuHeaderSub}>#{p.pid || 'draft'}</Text>
                            </View>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { exportSubmissionsToSheets(p, subs); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#ecfdf5' }]}>
                                <Text style={{ fontSize: 13 }}>📊</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#059669' }]}>Export Responses</Text>
                                <Text style={styles.zdMenuItemSub}>Download spreadsheet (.csv)</Text>
                              </View>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleOpenManualReviewForPipeline(p); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#fffbeb' }]}>
                                <Text style={{ fontSize: 13 }}>⚖️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#b45309' }]}>Review Submissions</Text>
                                <Text style={styles.zdMenuItemSub}>Manual audit & approval queue</Text>
                              </View>
                            </TouchableOpacity>

                            <View style={styles.zdMenuDivider} />

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { copyToClipboard(p.link); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#eff6ff' }]}>
                                <Text style={{ fontSize: 13 }}>📋</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.zdMenuItemTitle}>Copy Shareable Link</Text>
                                <Text style={styles.zdMenuItemSub}>Direct applicant verification URL</Text>
                              </View>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleEditPipeline(p); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#f8fafc' }]}>
                                <Text style={{ fontSize: 13 }}>✏️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.zdMenuItemTitle}>Edit in Builder</Text>
                                <Text style={styles.zdMenuItemSub}>Modify form questions & flow</Text>
                              </View>
                            </TouchableOpacity>

                            <View style={styles.zdMenuDivider} />

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleDeletePipeline(p.pid); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#fef2f2' }]}>
                                <Text style={{ fontSize: 13 }}>🗑️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#dc2626' }]}>Delete Pipeline</Text>
                                <Text style={styles.zdMenuItemSub}>Permanently delete this form</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        </>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* TABLE / LIST VIEW */}
          {viewMode === 'list' && (
            <View style={styles.zdTableWrapper}>
              <View style={styles.zdTableHeader}>
                <Text style={[styles.zdTableTh, { flex: 3.2 }]}>Form Name & Identifier</Text>
                <Text style={[styles.zdTableTh, { flex: 1.2 }]}>Status</Text>
                <Text style={[styles.zdTableTh, { flex: 1.6 }]}>Submissions</Text>
                <Text style={[styles.zdTableTh, { flex: 1.4 }]}>Date Created</Text>
                <Text style={[styles.zdTableTh, { flex: 2.6, textAlign: 'right' }]}>Actions</Text>
              </View>

              {filteredPipelines.map((p, idx) => {
                const isMenuOpen = activeMenuPid === `table-${p.pid}`;
                const subs = getSubmissionsForPipeline(p);
                const subCount = subs.length;
                const isLive = p.status === 'published';
                const formattedDate = formatFormDate(p.created_at);

                return (
                  <View 
                    key={p.pid || idx} 
                    style={[styles.zdTableRow, isMenuOpen && { zIndex: 100001, elevation: 100001 }]}
                  >
                    {/* Left: Form Info */}
                    <TouchableOpacity
                      style={{ flex: 3.2, flexDirection: 'row', alignItems: 'center', gap: 12 }}
                      onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}
                    >
                      <View style={styles.zdTableIconBox}>
                        <Text style={{ fontSize: 15 }}>📋</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.zdTableTitle} numberOfLines={1}>{p.name || p.pid || 'Untitled form'}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                          <Text style={styles.zdTablePid}>#{p.pid || 'draft'}</Text>
                          <Text style={{ fontSize: 10, color: '#cbd5e1' }}>•</Text>
                          <Text style={{ fontSize: 11, color: '#94a3b8' }}>ID Verification Flow</Text>
                        </View>
                      </View>
                    </TouchableOpacity>

                    {/* Status Pill */}
                    <View style={{ flex: 1.2 }}>
                      <View style={[styles.zdPillBadge, { alignSelf: 'flex-start', backgroundColor: isLive ? '#ecfdf5' : '#fffbeb', borderColor: isLive ? '#bbf7d0' : '#fde68a' }]}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: isLive ? '#16a34a' : '#d97706', marginRight: 5 }} />
                        <Text style={[styles.zdPillBadgeText, { color: isLive ? '#15803d' : '#b45309' }]}>
                          {isLive ? 'Active' : 'Draft'}
                        </Text>
                      </View>
                    </View>

                    {/* Submissions Count Badge */}
                    <TouchableOpacity
                      style={{ flex: 1.6 }}
                      onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: 'rgba(0, 128, 128, 0.06)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 }}>
                        <Text style={{ fontSize: 12 }}>📊</Text>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#008080' }}>
                          {subCount} {subCount === 1 ? 'Response' : 'Responses'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {/* Created Date */}
                    <Text style={[styles.zdTableSubText, { flex: 1.4 }]}>
                      {formattedDate}
                    </Text>

                    {/* Action Buttons + Dropdown */}
                    <View style={{ flex: 2.6, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, position: 'relative', zIndex: isMenuOpen ? 100001 : 1 }}>
                      <TouchableOpacity
                        style={styles.zdListManageBtn}
                        onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}
                      >
                        <Text style={styles.zdListManageBtnText}>Manage Form</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.zdListLaunchBtn}
                        onPress={() => openGeneratedLink(p.link)}
                      >
                        <Text style={styles.zdListLaunchBtnText}>Launch Flow ↗</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.zdCardMoreBtn, isMenuOpen && styles.zdCardMoreBtnActive]}
                        activeOpacity={0.7}
                        onPress={() => setActiveMenuPid(isMenuOpen ? null : `table-${p.pid}`)}
                      >
                        <Text style={[styles.zdCardMoreBtnText, isMenuOpen && styles.zdCardMoreBtnTextActive]}>•••</Text>
                      </TouchableOpacity>

                      {/* Professional Overflow Dropdown */}
                      {isMenuOpen && (
                        <>
                          <TouchableOpacity
                            style={styles.zdMenuBackdrop}
                            activeOpacity={1}
                            onPress={() => setActiveMenuPid(null)}
                          />
                          <View style={styles.zdMenuDropdown}>
                            <View style={styles.zdMenuHeader}>
                              <Text style={styles.zdMenuHeaderText}>FORM OPTIONS</Text>
                              <Text style={styles.zdMenuHeaderSub}>#{p.pid || 'draft'}</Text>
                            </View>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { exportSubmissionsToSheets(p, subs); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#ecfdf5' }]}>
                                <Text style={{ fontSize: 13 }}>📊</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#059669' }]}>Export Responses</Text>
                                <Text style={styles.zdMenuItemSub}>Download spreadsheet (.csv)</Text>
                              </View>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleOpenManualReviewForPipeline(p); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#fffbeb' }]}>
                                <Text style={{ fontSize: 13 }}>⚖️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#b45309' }]}>Manual Audit Queue</Text>
                                <Text style={styles.zdMenuItemSub}>Review flagged submissions</Text>
                              </View>
                            </TouchableOpacity>

                            <View style={styles.zdMenuDivider} />

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { copyToClipboard(p.link); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#eff6ff' }]}>
                                <Text style={{ fontSize: 13 }}>📋</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.zdMenuItemTitle}>Copy Shareable Link</Text>
                                <Text style={styles.zdMenuItemSub}>Direct applicant verification URL</Text>
                              </View>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleEditPipeline(p); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#f8fafc' }]}>
                                <Text style={{ fontSize: 13 }}>✏️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.zdMenuItemTitle}>Edit in Builder</Text>
                                <Text style={styles.zdMenuItemSub}>Modify form questions & flow</Text>
                              </View>
                            </TouchableOpacity>

                            <View style={styles.zdMenuDivider} />

                            <TouchableOpacity
                              style={styles.zdMenuItem}
                              onPress={() => { handleDeletePipeline(p.pid); setActiveMenuPid(null); }}
                            >
                              <View style={[styles.zdMenuIconBox, { backgroundColor: '#fef2f2' }]}>
                                <Text style={{ fontSize: 13 }}>🗑️</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.zdMenuItemTitle, { color: '#dc2626' }]}>Delete Pipeline</Text>
                                <Text style={styles.zdMenuItemSub}>Permanently delete this form</Text>
                              </View>
                            </TouchableOpacity>
                          </View>
                        </>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* EMPTY STATE */}
          {filteredPipelines.length === 0 && (
            <View style={styles.zdEmptyState}>
              <View style={styles.zdEmptyIconBox}>
                <Text style={{ fontSize: 28 }}>🔍</Text>
              </View>
              <Text style={styles.zdEmptyTitle}>No verification pipelines found</Text>
              <Text style={styles.zdEmptySub}>
                {formSearchQuery
                  ? `No pipelines match your search "${formSearchQuery}". Try clearing the search.`
                  : "You haven't created any verification forms yet. Create a blank form or start from an identity template."}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
                <TouchableOpacity
                  style={styles.zdPrimaryActionBtn}
                  onPress={handleCreateBlankForm}
                >
                  <Text style={styles.zdPrimaryActionBtnText}>+ Create Verification Form</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.zdSecondaryActionBtn}
                  onPress={() => handleLoadTemplate(['AADHAAR_FACE'])}
                >
                  <Text style={styles.zdSecondaryActionBtnText}>🆔 Aadhaar Template</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.zdSecondaryActionBtn}
                  onPress={() => handleLoadTemplate(['PAN_FACE'])}
                >
                  <Text style={styles.zdSecondaryActionBtnText}>🛡️ PAN Template</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    );
  };

  // --- Render 2: Form & Pipeline Builder ---
  const renderBuilder = () => {
    const FIELD_TYPES = [
      { id: 'short_answer', label: 'Short answer', icon: '📝' },
      { id: 'paragraph', label: 'Paragraph', icon: '📄' },
      { id: 'multiple_choice', label: 'Multiple choice', icon: '🔘' },
      { id: 'checkboxes', label: 'Checkboxes', icon: '☑️' },
      { id: 'dropdown', label: 'Dropdown', icon: '▾' },
      { id: 'date', label: 'Date', icon: '📅' },
      { id: 'file_upload', label: 'File upload', icon: '📁' }
    ];

    const pages = partitionFlowBlocks(flowBlocks);
    const questionCount = flowBlocks.filter(b => b.kind === 'question').length;
    const moduleCount = flowBlocks.filter(b => b.kind === 'module').length;

    return (
      <View style={{ width: '100%', maxWidth: 840, alignSelf: 'center', paddingBottom: 100, paddingHorizontal: 16 }}>
        {/* 1. Top Sticky Navigation & Action Bar */}
        <View style={{
          backgroundColor: '#ffffff',
          borderRadius: 14,
          paddingHorizontal: 20,
          paddingVertical: 14,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 24,
          boxShadow: '0 4px 20px -2px rgba(0,0,0,0.06)',
          borderWidth: 1,
          borderColor: '#e2e8f0'
        }}>
          {/* Left: Breadcrumb Navigation */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: '#f8fafc',
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: '#e2e8f0',
                cursor: 'pointer'
              }}
              onPress={() => setActiveTab('dashboard')}
            >
              <Text style={{ fontSize: 13, color: '#475569', fontWeight: '700' }}>← Dashboard</Text>
            </TouchableOpacity>

            <View style={{ width: 1, height: 16, backgroundColor: '#cbd5e1' }} />

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: '#0f172a', maxWidth: 220 }} numberOfLines={1}>
                {formTitle || 'Untitled form'}
              </Text>
              <View style={{ backgroundColor: '#ecfdf5', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: '#a7f3d0' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#059669' }}>🟢 Pipeline Studio</Text>
              </View>
            </View>
          </View>

          {/* Center: Flow Counter Badges */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <View style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 }}>
              <Text style={{ fontSize: 11, color: '#475569', fontWeight: '700' }}>
                📋 {questionCount} {questionCount === 1 ? 'Question' : 'Questions'}
              </Text>
            </View>
            <View style={{ backgroundColor: 'rgba(0, 128, 128, 0.08)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(0, 128, 128, 0.22)' }}>
              <Text style={{ fontSize: 11, color: '#008080', fontWeight: '800' }}>
                🛡️ {moduleCount} {moduleCount === 1 ? 'Module' : 'Modules'}
              </Text>
            </View>
            <View style={{ backgroundColor: '#ecfdf5', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: '#a7f3d0' }}>
              <Text style={{ fontSize: 11, color: '#059669', fontWeight: '700' }}>
                📄 {pages.length} {pages.length === 1 ? 'Page' : 'Pages'}
              </Text>
            </View>
          </View>

          {/* Right: Actions */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity
              style={{
                backgroundColor: '#ffffff',
                borderWidth: 1.5,
                borderColor: '#cbd5e1',
                paddingHorizontal: 14,
                paddingVertical: 7,
                borderRadius: 8,
                cursor: 'pointer'
              }}
              onPress={() => { setPreviewActivePageIndex(0); setFormPreviewVisible(true); }}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#1e293b' }}>👁️ Preview Flow</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                backgroundColor: '#008080',
                paddingHorizontal: 16,
                paddingVertical: 8,
                borderRadius: 8,
                boxShadow: '0 2px 8px rgba(0, 128, 128, 0.35)',
                cursor: 'pointer'
              }}
              onPress={generateLink}
              testID="save-deploy-btn"
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#ffffff' }}>Save & Publish Flow 🚀</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 1B. Form Folder Context Switcher (Keeps all edits & submissions inside the selected Form Folder) */}
        <View style={{
          backgroundColor: '#f8fafc',
          borderRadius: 12,
          padding: 12,
          marginBottom: 16,
          borderWidth: 1,
          borderColor: '#e2e8f0'
        }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155' }}>
              📁 Active Form Folder: <Text style={{ color: '#008080' }}>{formTitle || 'Untitled form'}</Text> {currentPid ? `(#${currentPid})` : '(New Folder — Save to assign ID)'}
            </Text>
            <TouchableOpacity
              style={{ backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 }}
              onPress={handleCreateBlankForm}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#008080' }}>+ New Form Folder</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
            {savedPipelines.map((sp) => {
              const isSelected = currentPid === sp.pid;
              const folderCount = getSubmissionsForPipeline(sp).length;
              return (
                <TouchableOpacity
                  key={sp.pid}
                  onPress={() => handleEditPipeline(sp)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 8,
                    borderWidth: 1,
                    backgroundColor: isSelected ? '#008080' : '#ffffff',
                    borderColor: isSelected ? '#008080' : '#cbd5e1'
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: isSelected ? '#ffffff' : '#334155' }}>
                    📁 {sp.name || sp.pid} ({folderCount})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* 2. Form Settings Header Card */}
        <View style={{
          backgroundColor: '#ffffff',
          borderRadius: 16,
          overflow: 'hidden',
          marginBottom: 20,
          boxShadow: '0 4px 20px -2px rgba(0,0,0,0.05)',
          borderWidth: 1,
          borderColor: '#e2e8f0'
        }}>
          <View style={{ height: 6, backgroundColor: '#008080', width: '100%' }} />
          <View style={{ padding: 24 }}>
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#008080', letterSpacing: 0.5, marginBottom: 6 }}>
              FORM FOLDER HEADING (SUBMISSIONS ARE GROUPED UNDER THIS SECTION)
            </Text>
            <TextInput
              style={{
                fontSize: 24,
                fontWeight: '800',
                color: '#0f172a',
                borderBottomWidth: 1,
                borderBottomColor: '#f1f5f9',
                paddingBottom: 10,
                marginBottom: 12,
                outlineStyle: 'none',
                fontFamily: "'Manrope', sans-serif"
              }}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder="Untitled Verification Form"
              placeholderTextColor="#94a3b8"
            />
            <TextInput
              style={{
                fontSize: 14,
                color: '#475569',
                lineHeight: 22,
                borderBottomWidth: 1,
                borderBottomColor: 'transparent',
                paddingVertical: 6,
                outlineStyle: 'none',
                fontFamily: "'Manrope', sans-serif"
              }}
              value={formDescription}
              onChangeText={setFormDescription}
              placeholder="Add instructions for applicants completing verification..."
              placeholderTextColor="#94a3b8"
              multiline
            />

            {/* Workflow Capability Badges */}
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#f1f5f9' }}>
              <View style={{ backgroundColor: 'rgba(0, 128, 128, 0.06)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(0, 128, 128, 0.2)' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#008080' }}>✓ Auto Document OCR</Text>
              </View>
              <View style={{ backgroundColor: '#ecfdf5', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#a7f3d0' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#059669' }}>✓ Live Face Biometrics</Text>
              </View>
              <View style={{ backgroundColor: '#eff6ff', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#bfdbfe' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#2563eb' }}>✓ 3D Anti-Spoof Liveness</Text>
              </View>
            </View>
          </View>
        </View>

        {/* 3. Connected Pipeline Flow Sequence */}
        <View style={{ width: '100%' }}>
          {flowBlocks.map((block, index) => {
            let pageNumber = 1;
            for (let i = 0; i < index; i++) {
              if (flowBlocks[i].kind === 'page_break') pageNumber++;
            }

            const isQuestion = block.kind === 'question';
            const isModule = block.kind === 'module';
            const isPageBreak = block.kind === 'page_break';
            const isActive = activeFieldId === block.id;

            return (
              <View key={block.id} style={{ width: '100%' }}>
                {/* Visual Pipeline Connector Stem (between previous card and this card) */}
                {index > 0 && (
                  <View style={{ alignItems: 'center', marginVertical: 8 }}>
                    <View style={{ width: 2, height: 16, backgroundColor: '#cbd5e1' }} />
                    {/* Quick In-line Inserter Bar between steps */}
                    <View style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      backgroundColor: '#ffffff',
                      paddingHorizontal: 12,
                      paddingVertical: 5,
                      borderRadius: 20,
                      borderWidth: 1,
                      borderColor: '#e2e8f0',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.04)'
                    }}>
                      <TouchableOpacity
                        onPress={() => addBlock('question', { title: 'Untitled Question', type: 'short_answer', required: false }, index)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#008080' }}>+ Question</Text>
                      </TouchableOpacity>
                      <Text style={{ color: '#cbd5e1', fontSize: 10 }}>•</Text>
                      <TouchableOpacity
                        onPress={() => addBlock('module', { moduleId: 'AADHAAR_FACE' }, index)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#008080' }}>🛡️ + Module</Text>
                      </TouchableOpacity>
                      <Text style={{ color: '#cbd5e1', fontSize: 10 }}>•</Text>
                      <TouchableOpacity
                        onPress={() => addBlock('page_break', { title: `Page ${pageNumber + 1} Section` }, index)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#0f766e' }}>📄 + Break</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={{ width: 2, height: 16, backgroundColor: '#cbd5e1' }} />
                  </View>
                )}

                {/* Drop indicator before card */}
                {_showDropBefore(index) && (
                  <View className="dropIndicator" style={styles.dropIndicator} />
                )}

                {/* Main Card Container */}
                <View
                  draggable={true}
                  onDragStart={(e) => _onDragStart(e, index)}
                  onDragOver={(e) => _onDragOver(e, index)}
                  onDrop={(e) => _onDrop(e, index)}
                  onDragEnd={_onDragEnd}
                  className={draggedIndex === index ? "pipelineNodeDragging" : ""}
                  style={[
                    {
                      backgroundColor: '#ffffff',
                      borderRadius: 14,
                      borderWidth: isModule ? 1.5 : (isPageBreak ? 1.5 : (isActive ? 1.5 : 1)),
                      borderColor: isModule ? 'rgba(0, 128, 128, 0.28)' : (isPageBreak ? '#0f766e' : (isActive ? '#008080' : '#e2e8f0')),
                      borderLeftWidth: 5,
                      borderLeftColor: isModule ? '#008080' : (isPageBreak ? '#0f766e' : (isActive ? '#008080' : '#475569')),
                      borderStyle: isPageBreak ? 'dashed' : 'solid',
                      boxShadow: isActive ? '0 8px 24px rgba(0, 128, 128, 0.12)' : '0 2px 10px rgba(0,0,0,0.03)',
                      padding: 20,
                      opacity: draggedIndex === index ? 0.45 : 1,
                      transition: 'all 0.15s ease'
                    },
                    draggedIndex === index && styles.pipelineNodeDragging
                  ]}
                >
                  {/* Card Header Bar */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {/* Drag Grip Handle */}
                      <View
                        className="dragGrip"
                        style={styles.dragGrip}
                        title="Drag to rearrange step"
                      >
                        <Text style={{ fontSize: 16, color: '#64748b', fontWeight: 'bold' }}>⠿</Text>
                      </View>

                      {/* Step Number Tag */}
                      <View style={{
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 6,
                        backgroundColor: '#0f172a'
                      }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#ffffff', letterSpacing: 0.5 }}>
                          STEP {index + 1 < 10 ? `0${index + 1}` : index + 1}
                        </Text>
                      </View>

                      {/* Kind Pill Badge */}
                      <View style={{
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                        borderRadius: 16,
                        backgroundColor: isModule ? 'rgba(0, 128, 128, 0.08)' : (isPageBreak ? '#f0fdfa' : '#f8fafc'),
                        borderWidth: 1,
                        borderColor: isModule ? 'rgba(0, 128, 128, 0.22)' : (isPageBreak ? '#99f6e4' : '#e2e8f0')
                      }}>
                        <Text style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: isModule ? '#008080' : (isPageBreak ? '#0f766e' : '#475569')
                        }}>
                          {isModule ? '🛡️ Verification Module' : (isPageBreak ? '📄 Page Section Break' : '📝 Applicant Input')}
                        </Text>
                      </View>

                      <Text style={{ fontSize: 11, color: '#94a3b8', fontWeight: '600' }}>
                        Page {pageNumber}
                      </Text>
                    </View>

                    {/* Card Actions: Duplicate & Delete */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TouchableOpacity
                        onPress={() => duplicateBlock(block.id)}
                        style={{
                          backgroundColor: '#f8fafc',
                          borderWidth: 1,
                          borderColor: '#cbd5e1',
                          borderRadius: 6,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          cursor: 'pointer'
                        }}
                        title="Duplicate step"
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: '#334155' }}>📋 Copy</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => deleteBlock(block.id)}
                        style={{
                          backgroundColor: '#fee2e2',
                          borderWidth: 1,
                          borderColor: '#fca5a5',
                          borderRadius: 6,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          cursor: 'pointer'
                        }}
                        title="Delete step"
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#b91c1c' }}>🗑️ Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* ────────────────── 1. QUESTION CARD BODY ────────────────── */}
                  {isQuestion && (
                    <View>
                      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                        <TextInput
                          value={block.title}
                          onFocus={() => setActiveFieldId(block.id)}
                          onChangeText={(val) => updateBlock(block.id, 'title', val)}
                          placeholder="Question Title (e.g. Full Legal Name)"
                          placeholderTextColor="#94a3b8"
                          style={{
                            flex: 1,
                            minWidth: 220,
                            paddingHorizontal: 14,
                            paddingVertical: 10,
                            fontSize: 15,
                            fontWeight: '600',
                            color: '#0f172a',
                            borderRadius: 8,
                            borderWidth: 1.5,
                            borderColor: '#cbd5e1',
                            backgroundColor: '#f8fafc',
                            outlineStyle: 'none',
                            fontFamily: "'Manrope', sans-serif"
                          }}
                        />

                        {/* Styled Type Selector Pill Bar */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          {FIELD_TYPES.map(t => {
                            const isSelected = block.type === t.id;
                            return (
                              <TouchableOpacity
                                key={t.id}
                                onPress={() => updateBlock(block.id, 'type', t.id)}
                                style={{
                                  paddingHorizontal: 9,
                                  paddingVertical: 6,
                                  borderRadius: 6,
                                  borderWidth: 1,
                                  borderColor: isSelected ? '#008080' : '#e2e8f0',
                                  backgroundColor: isSelected ? 'rgba(0, 128, 128, 0.08)' : '#ffffff',
                                  cursor: 'pointer'
                                }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: isSelected ? '700' : '600', color: isSelected ? '#008080' : '#64748b' }}>
                                  {t.icon} {t.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      {/* Candidate Response Visual Preview & Options Editor */}
                      <View style={{ paddingVertical: 8, marginBottom: 12 }}>
                        {block.type === 'short_answer' && (
                          <View style={{ borderBottomWidth: 1.5, borderBottomColor: '#cbd5e1', borderStyle: 'dotted', width: '55%', paddingVertical: 6 }}>
                            <Text style={{ color: '#94a3b8', fontSize: 13, fontStyle: 'italic' }}>Short-answer candidate text</Text>
                          </View>
                        )}
                        {block.type === 'paragraph' && (
                          <View style={{ borderBottomWidth: 1.5, borderBottomColor: '#cbd5e1', borderStyle: 'dotted', width: '80%', paddingVertical: 12 }}>
                            <Text style={{ color: '#94a3b8', fontSize: 13, fontStyle: 'italic' }}>Detailed paragraph response text</Text>
                          </View>
                        )}
                        {['multiple_choice', 'checkboxes', 'dropdown'].includes(block.type) && (
                          <View style={{ gap: 8 }}>
                            {(block.options || ['Option 1']).map((opt, oIdx) => (
                              <View key={oIdx} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Text style={{ color: '#64748b', fontSize: 14 }}>
                                  {block.type === 'multiple_choice' ? '🔘' : (block.type === 'checkboxes' ? '☑️' : `${oIdx + 1}.`)}
                                </Text>
                                <TextInput
                                  value={opt}
                                  onChangeText={(val) => updateOption(block.id, oIdx, val)}
                                  placeholder={`Option ${oIdx + 1}`}
                                  placeholderTextColor="#94a3b8"
                                  style={{
                                    flex: 1,
                                    maxWidth: 360,
                                    paddingHorizontal: 10,
                                    paddingVertical: 6,
                                    borderWidth: 1,
                                    borderColor: '#cbd5e1',
                                    borderRadius: 6,
                                    fontSize: 13,
                                    color: '#0f172a',
                                    backgroundColor: '#ffffff',
                                    outlineStyle: 'none'
                                  }}
                                />
                                {(block.options || []).length > 1 && (
                                  <TouchableOpacity
                                    onPress={() => deleteOption(block.id, oIdx)}
                                    style={{ padding: 4, cursor: 'pointer' }}
                                  >
                                    <Text style={{ color: '#94a3b8', fontSize: 14 }}>✕</Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                            ))}
                            <TouchableOpacity
                              onPress={() => addOption(block.id)}
                              style={{ paddingVertical: 4, alignSelf: 'flex-start', cursor: 'pointer' }}
                            >
                              <Text style={{ color: '#008080', fontWeight: '700', fontSize: 12 }}>+ Add Option</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                        {block.type === 'date' && (
                          <View style={{ backgroundColor: '#f8fafc', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 6, alignSelf: 'flex-start', borderWidth: 1, borderColor: '#e2e8f0' }}>
                            <Text style={{ color: '#64748b', fontSize: 12 }}>📅 Month, day, year picker</Text>
                          </View>
                        )}
                        {block.type === 'file_upload' && (
                          <View style={{ backgroundColor: 'rgba(0, 128, 128, 0.05)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(0, 128, 128, 0.2)' }}>
                            <Text style={{ color: '#008080', fontSize: 12, fontWeight: '700' }}>📁 Applicant document upload (PDF, JPG, PNG)</Text>
                          </View>
                        )}
                      </View>

                      {/* Card Footer: Custom Switch Toggle for Required */}
                      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 12 }}>
                        <TouchableOpacity
                          activeOpacity={0.8}
                          onPress={() => updateBlock(block.id, 'required', !block.required)}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer' }}
                        >
                          <Text style={{ fontSize: 13, fontWeight: '600', color: '#475569', fontFamily: "'Manrope', sans-serif" }}>
                            Required for applicant
                          </Text>
                          <View style={{
                            width: 38,
                            height: 22,
                            borderRadius: 11,
                            backgroundColor: block.required ? '#008080' : '#e2e8f0',
                            padding: 2,
                            justifyContent: 'center'
                          }}>
                            <View style={{
                              width: 18,
                              height: 18,
                              borderRadius: 9,
                              backgroundColor: '#ffffff',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                              alignSelf: block.required ? 'flex-end' : 'flex-start'
                            }} />
                          </View>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* ────────────────── 2. VERIFICATION MODULE CARD BODY ────────────────── */}
                  {isModule && (
                    <View style={{ gap: 14 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1, minWidth: 240 }}>
                          <View style={{
                            width: 48,
                            height: 48,
                            borderRadius: 12,
                            backgroundColor: 'rgba(0, 128, 128, 0.08)',
                            borderWidth: 1,
                            borderColor: 'rgba(0, 128, 128, 0.2)',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}>
                            <Text style={{ fontSize: 24 }}>{block.icon || '🛡️'}</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontWeight: '800', fontSize: 16, color: '#0f172a' }}>
                              {block.name}
                            </Text>
                            <Text style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
                              {block.desc}
                            </Text>
                          </View>
                        </View>

                        {/* Switch Module Quick Buttons */}
                        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                          {availableModules.map(m => {
                            const isCur = block.moduleId === m.id;
                            return (
                              <TouchableOpacity
                                key={m.id}
                                onPress={() => updateBlock(block.id, 'moduleId', m.id)}
                                style={{
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                  borderRadius: 6,
                                  borderWidth: 1,
                                  borderColor: isCur ? '#008080' : '#e2e8f0',
                                  backgroundColor: isCur ? 'rgba(0, 128, 128, 0.08)' : '#ffffff',
                                  cursor: 'pointer'
                                }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: isCur ? '700' : '600', color: isCur ? '#008080' : '#64748b' }}>
                                  {m.id.replace('_', ' ')}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      {/* Capabilities Row */}
                      <View style={{
                        flexDirection: 'row',
                        gap: 12,
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        backgroundColor: 'rgba(0, 128, 128, 0.04)',
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: 'rgba(0, 128, 128, 0.16)'
                      }}>
                        <Text style={{ fontSize: 11, color: '#008080', fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                          ⚡ VERIFICATION CHECKS:
                        </Text>
                        <Text style={{ fontSize: 12, color: '#0f766e', fontWeight: '600' }}>✓ Auto Document OCR</Text>
                        <Text style={{ fontSize: 12, color: '#cbd5e1' }}>•</Text>
                        <Text style={{ fontSize: 12, color: '#0f766e', fontWeight: '600' }}>✓ Live Face Biometrics</Text>
                        <Text style={{ fontSize: 12, color: '#cbd5e1' }}>•</Text>
                        <Text style={{ fontSize: 12, color: '#0f766e', fontWeight: '600' }}>✓ 3D Anti-Spoof Liveness</Text>
                      </View>
                    </View>
                  )}

                  {/* ────────────────── 3. PAGE BREAK CARD BODY ────────────────── */}
                  {isPageBreak && (
                    <View style={{ gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text style={{ fontSize: 20 }}>📑</Text>
                        <TextInput
                          value={block.title}
                          onChangeText={(val) => updateBlock(block.id, 'title', val)}
                          placeholder="Page Section Title (e.g. Identity Documents)"
                          placeholderTextColor="#94a3b8"
                          style={{
                            flex: 1,
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                            fontSize: 15,
                            fontWeight: '700',
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: '#0f766e',
                            color: '#0f766e',
                            backgroundColor: '#f0fdfa',
                            outlineStyle: 'none'
                          }}
                        />
                      </View>
                      <Text style={{ fontSize: 12, color: '#0f766e', backgroundColor: 'rgba(15, 118, 110, 0.08)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 }}>
                        ℹ️ Multi-page Section: Questions above this step appear on Page {pageNumber}. Subsequent items advance to Page {pageNumber + 1}.
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            );
          })}

          {/* Drop indicator after last card */}
          {_showDropBefore(flowBlocks.length) && (
            <View className="dropIndicator" style={styles.dropIndicator} />
          )}

          {/* 4. Prominent In-Line Action Dock: Add Question, Module, Page Break */}
          <View style={{
            marginTop: 20,
            marginBottom: 20,
            backgroundColor: '#ffffff',
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: '#e2e8f0',
            padding: 18,
            boxShadow: '0 4px 16px rgba(0,0,0,0.04)',
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14
          }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#008080' }} />
              <View>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a', fontFamily: "'Manrope', sans-serif" }}>
                  Add Next Element to Flow:
                </Text>
                <Text style={{ fontSize: 11, color: '#64748b' }}>
                  Insert a new question, verification step, or page break
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {/* 1. Add Question Button */}
              <TouchableOpacity
                onPress={() => {
                  addBlock('question', { title: 'Untitled Question', type: 'short_answer', required: false });
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: '#008080',
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: 8,
                  cursor: 'pointer',
                  boxShadow: '0 2px 8px rgba(0, 128, 128, 0.28)'
                }}
              >
                <Text style={{ fontSize: 15, color: '#ffffff', fontWeight: '800' }}>+</Text>
                <Text style={{ fontSize: 13, color: '#ffffff', fontWeight: '700', fontFamily: "'Manrope', sans-serif" }}>
                  Add Question
                </Text>
              </TouchableOpacity>

              {/* 2. Add Verification Module Select */}
              <View style={{ position: 'relative' }}>
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      const m = availableModules.find(item => item.id === e.target.value);
                      if (m) {
                        addBlock('module', m);
                      }
                      e.target.value = '';
                    }
                  }}
                  defaultValue=""
                  style={{
                    padding: '9px 14px',
                    borderRadius: 8,
                    border: '1.5px solid #008080',
                    backgroundColor: 'rgba(0, 128, 128, 0.05)',
                    color: '#008080',
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: 'pointer',
                    outline: 'none',
                    fontFamily: "'Manrope', sans-serif"
                  }}
                >
                  <option value="" disabled>🛡️ + Add Verification Module ▾</option>
                  {availableModules.map(m => (
                    <option key={m.id} value={m.id}>🛡️ {m.name}</option>
                  ))}
                </select>
              </View>

              {/* 3. Add Page Break Button */}
              <TouchableOpacity
                onPress={() => {
                  addBlock('page_break', { title: `Page ${pages.length + 1} Section` });
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: '#f0fdfa',
                  borderWidth: 1.5,
                  borderColor: '#99f6e4',
                  paddingHorizontal: 14,
                  paddingVertical: 9,
                  borderRadius: 8,
                  cursor: 'pointer'
                }}
              >
                <Text style={{ fontSize: 13 }}>📄</Text>
                <Text style={{ fontSize: 12, color: '#0f766e', fontWeight: '700', fontFamily: "'Manrope', sans-serif" }}>
                  + Page Break
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* 5. Bottom Save Action Floating Footer */}
        <View style={{
          padding: 22,
          backgroundColor: '#ffffff',
          borderRadius: 14,
          borderWidth: 1,
          borderColor: '#e2e8f0',
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          boxShadow: '0 4px 16px rgba(0,0,0,0.04)'
        }}>
          <View style={{ flex: 1, minWidth: 240 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#0f172a' }}>Ready to deploy this verification flow?</Text>
            <Text style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
              Configured with {questionCount} questions and {moduleCount} verification steps across {pages.length} {pages.length === 1 ? 'page' : 'pages'}.
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: '#008080', paddingHorizontal: 26, paddingVertical: 12, borderRadius: 8, marginBottom: 0 }]}
            onPress={generateLink}
            testID="save-deploy-bottom-btn"
          >
            <Text style={[styles.btnText, { fontWeight: '700' }]}>Save & Review for Publish 🚀</Text>
          </TouchableOpacity>
        </View>

        {/* Form Interactive Preview Modal */}
        <Modal visible={formPreviewVisible} transparent={true} animationType="fade">
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContent, { maxWidth: 720, width: '94%', maxHeight: '90%', padding: 18 }]}>
              <ScrollView style={{ width: '100%' }}>
                <View style={{ backgroundColor: '#008080', height: 8, borderTopLeftRadius: 12, borderTopRightRadius: 12, width: '100%' }} />
                <View style={{ padding: 18 }}>
                  {(() => {
                    const previewPages = partitionFlowBlocks(flowBlocks);
                    const curPageIdx = Math.min(previewActivePageIndex, previewPages.length - 1);
                    const curPage = previewPages[curPageIdx] || { blocks: [] };
                    const isFirstPage = curPageIdx === 0;
                    const isLastPage = curPageIdx === previewPages.length - 1;

                    return (
                      <View>
                        {/* Page Header */}
                        <View style={{ marginBottom: 20 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                            <Text style={{ fontSize: 22, fontWeight: '800', color: '#1e293b' }}>
                              {isFirstPage ? (formTitle || 'Untitled form') : (curPage.header?.title || `Page ${curPageIdx + 1}`)}
                            </Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#008080', backgroundColor: 'rgba(0, 128, 128, 0.06)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
                              Page {curPageIdx + 1} of {previewPages.length}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 14, color: '#64748b' }}>
                            {isFirstPage ? (formDescription || 'Please provide your details below.') : (curPage.header?.desc || 'Complete the items on this section.')}
                          </Text>
                        </View>

                        {/* Page Blocks */}
                        <View style={{ gap: 16 }}>
                          {curPage.blocks.map((b, idx) => (
                            <View key={b.id || idx}>
                              {b.kind === 'question' && (
                                <View style={{ borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, padding: 16, backgroundColor: '#fafafa' }}>
                                  <Text style={{ fontSize: 14, fontWeight: '600', color: '#1e293b', marginBottom: 8 }}>
                                    {b.title || `Question ${idx + 1}`}
                                    {b.required && <Text style={{ color: '#ef4444' }}> *</Text>}
                                  </Text>
                                  {b.type === 'paragraph' ? (
                                    <TextInput placeholder="Your answer" multiline style={{ borderBottomWidth: 1, borderBottomColor: '#cbd5e1', paddingVertical: 6, minHeight: 60 }} editable={false} />
                                  ) : ['multiple_choice', 'checkboxes', 'dropdown'].includes(b.type) ? (
                                    <View style={{ gap: 6 }}>
                                      {(b.options || ['Option 1']).map((opt, oi) => (
                                        <View key={oi} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                          <Text>{b.type === 'multiple_choice' ? '🔘' : '☑️'}</Text>
                                          <Text style={{ fontSize: 13, color: '#334155' }}>{opt}</Text>
                                        </View>
                                      ))}
                                    </View>
                                  ) : b.type === 'date' ? (
                                    <Text style={{ color: '#64748b', fontSize: 13 }}>📅 dd/mm/yyyy</Text>
                                  ) : b.type === 'file_upload' ? (
                                    <Text style={{ color: '#008080', fontSize: 13, fontWeight: '600' }}>📁 Upload document file</Text>
                                  ) : (
                                    <TextInput placeholder="Your answer" style={{ borderBottomWidth: 1, borderBottomColor: '#cbd5e1', paddingVertical: 6 }} editable={false} />
                                  )}
                                </View>
                              )}

                              {b.kind === 'module' && (
                                <View style={{ borderWidth: 2, borderColor: '#008080', borderRadius: 10, padding: 16, backgroundColor: '#fdfcfe' }}>
                                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                    <Text style={{ fontSize: 22 }}>{b.icon || '🛡️'}</Text>
                                    <View>
                                      <Text style={{ fontSize: 15, fontWeight: '800', color: '#008080' }}>{b.name}</Text>
                                      <Text style={{ fontSize: 12, color: '#64748b' }}>{b.desc}</Text>
                                    </View>
                                  </View>
                                  <View style={{ backgroundColor: 'rgba(0, 128, 128, 0.06)', padding: 10, borderRadius: 6, marginTop: 6 }}>
                                    <Text style={{ fontSize: 12, color: '#6b21a8', fontWeight: '600' }}>
                                      📸 Embedded on this page: Document Upload & Live Camera Face Match
                                    </Text>
                                  </View>
                                </View>
                              )}
                            </View>
                          ))}
                        </View>

                        {/* Page Preview Navigation */}
                        <View style={{ marginTop: 24, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 16, borderTopWidth: 1, borderTopColor: '#e2e8f0' }}>
                          <View>
                            {!isFirstPage && (
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#e2e8f0' }]}
                                onPress={() => setPreviewActivePageIndex(p => Math.max(0, p - 1))}
                              >
                                <Text style={[styles.btnSmallText, { color: '#1e293b' }]}>← Previous Page</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                            {!isLastPage && (
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#008080' }]}
                                onPress={() => setPreviewActivePageIndex(p => Math.min(previewPages.length - 1, p + 1))}
                              >
                                <Text style={styles.btnSmallText}>Next Page →</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              style={styles.btnOutline}
                              onPress={() => { setFormPreviewVisible(false); setPreviewActivePageIndex(0); }}
                            >
                              <Text style={styles.btnOutlineText}>Close Preview</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>
                    );
                  })()}
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    );
  };

  // --- Render 3: Manage Links (Pipelines Manager) ---
  const renderManageLinks = () => (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Manage Generated Pipeline Links</Text>
      <Text style={{color: COLORS.textMuted, marginBottom: 24}}>
        Click on any pipeline link to inspect applicant usage, PAN/Aadhaar details, and face match results.
      </Text>

      <View style={styles.tableHeader}>
        <Text style={[styles.tableCol, { flex: 1 }]}>Pipeline ID</Text>
        <Text style={[styles.tableCol, { flex: 2 }]}>Configured Modules</Text>
        <Text style={[styles.tableCol, { flex: 1 }]}>Applicants Count</Text>
        <Text style={[styles.tableCol, { flex: 1.5 }]}>Actions</Text>
      </View>

      {savedPipelines.map((p, idx) => (
        <View style={styles.tableRow} key={idx}>
          <Text style={[styles.tableCell, { flex: 1, fontWeight: '700', fontFamily: 'monospace', color: COLORS.primary }]}>{p.pid}</Text>
          <Text style={[styles.tableCell, { flex: 2 }]}>{Array.isArray(p.modules) ? p.modules.join(', ') : p.name}</Text>
          <Text style={[styles.tableCell, { flex: 1, fontWeight: '800' }]}>
            {recentVerifications.filter(v => v.pipeline_id === p.pid || v.session_id?.includes(p.pid) || v.rawRow?.metadata?.pipelineId === p.pid).length} Applicants
          </Text>
          <View style={{flexDirection: 'row', gap: 6, flex: 2}}>
            <TouchableOpacity style={styles.btnSmall} onPress={() => { setSelectedPipeline(p); setPipelineDetailVisible(true); }}>
              <Text style={styles.btnSmallText}>View Analytics 📊</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btnSmall, { backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#a7f3d0' }]}
              onPress={() => exportSubmissionsToSheets(p)}
            >
              <Text style={[styles.btnSmallText, { color: '#047857', fontWeight: '700' }]}>Export Sheets 📥</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btnSmall, {backgroundColor: '#f1f5f9'}]} onPress={() => openGeneratedLink(p.link)}>
              <Text style={[styles.btnSmallText, {color: COLORS.textMain}]}>Test Link 🚀</Text>
            </TouchableOpacity>
          </View>
        </View>
      ))}

      {savedPipelines.length === 0 && (
        <View style={{padding: 30, alignItems: 'center'}}>
          <Text style={{color: COLORS.textMuted, marginBottom: 12}}>No generated pipelines yet.</Text>
          <TouchableOpacity style={styles.btn} onPress={() => setActiveTab('builder')}>
            <Text style={styles.btnText}>Build Your First Pipeline</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  // --- Render 4: Manual Review Queue ---
  const renderReviewQueue = () => {
    const filteredQueue = reviewQueue.filter((item) => {
      if (reviewFolderFilter === 'all') return true;
      const targetPipe = savedPipelines.find(p => p.pid === reviewFolderFilter);
      return (
        item.pipeline_id === reviewFolderFilter ||
        item.session_id?.includes(reviewFolderFilter) ||
        item.rawRow?.metadata?.pipelineId === reviewFolderFilter ||
        item.rawRow?.metadata?.pid === reviewFolderFilter ||
        (targetPipe?.name && targetPipe.name !== 'Untitled form' && item.form_title === targetPipe.name)
      );
    });

    return (
      <View style={styles.card}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 10 }}>
          <View>
            <Text style={styles.cardTitle}>Manual Human Review Queue</Text>
            <Text style={{color: COLORS.textMuted}}>
              Applicants awaiting OCR &amp; face match review ({reviewQueue.length} total in Supabase).
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.btnSmall, { backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#cbd5e1', paddingHorizontal: 12, paddingVertical: 8 }]}
            onPress={fetchSupabaseData}
          >
            <Text style={[styles.btnSmallText, { color: '#0f172a', fontWeight: '700' }]}>
              {refreshingData ? 'Syncing...' : '⟳ Refresh Queue'}
            </Text>
          </TouchableOpacity>
        </View>

        {reviewNotice ? (
          <View style={{ backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 8, padding: 10, marginVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 12, color: '#92400e', fontWeight: '600', flex: 1 }}>{reviewNotice}</Text>
            <TouchableOpacity onPress={() => setReviewNotice('')} style={{ paddingHorizontal: 8 }}>
              <Text style={{ fontSize: 12, color: '#92400e', fontWeight: '700' }}>✕</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Form Folder Filter Bar */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 14 }} contentContainerStyle={{ gap: 8 }}>
          <TouchableOpacity
            onPress={() => { setReviewFolderFilter('all'); setReviewNotice(''); }}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 20,
              borderWidth: 1,
              backgroundColor: reviewFolderFilter === 'all' ? '#008080' : '#ffffff',
              borderColor: reviewFolderFilter === 'all' ? '#008080' : '#cbd5e1'
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: reviewFolderFilter === 'all' ? '#ffffff' : '#334155' }}>
              All Folders ({reviewQueue.length})
            </Text>
          </TouchableOpacity>
          {savedPipelines.map((sp) => {
            const count = reviewQueue.filter(item => (
              item.pipeline_id === sp.pid ||
              item.session_id?.includes(sp.pid) ||
              (sp.name && sp.name !== 'Untitled form' && item.form_title === sp.name)
            )).length;
            const active = reviewFolderFilter === sp.pid;
            return (
              <TouchableOpacity
                key={sp.pid}
                onPress={() => { setReviewFolderFilter(sp.pid); setReviewNotice(''); }}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 20,
                  borderWidth: 1,
                  backgroundColor: active ? '#008080' : '#ffffff',
                  borderColor: active ? '#008080' : '#cbd5e1'
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#ffffff' : '#334155' }}>
                  📁 {sp.name || sp.pid} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.tableHeader}>
          <Text style={[styles.tableCol, { flex: 1.2 }]}>Application ID &amp; Folder</Text>
          <Text style={[styles.tableCol, { flex: 1.8 }]}>User / Name</Text>
          <Text style={[styles.tableCol, { flex: 1.4 }]}>ID / Document #</Text>
          <Text style={[styles.tableCol, { flex: 1 }]}>Status</Text>
          <Text style={[styles.tableCol, { flex: 1.1, textAlign: 'right' }]}>Action</Text>
        </View>

        {refreshingData && filteredQueue.length === 0 ? (
          <View style={{ padding: 30, alignItems: 'center', gap: 10 }}>
            <ActivityIndicator size="small" color="#008080" />
            <Text style={{ color: '#64748b', fontWeight: '600' }}>Fetching verification submissions from Supabase...</Text>
          </View>
        ) : filteredQueue.length > 0 ? (
          filteredQueue.map((item, idx) => (
            <View style={styles.tableRow} key={item.session_id || idx}>
              <View style={{ flex: 1.2 }}>
                <Text style={[styles.tableCell, { fontWeight: '700', fontFamily: 'monospace' }]}>{item.id}</Text>
                <Text style={{ fontSize: 10, color: '#008080', fontWeight: '700', marginTop: 2 }} numberOfLines={1}>
                  📁 {item.form_title || item.pipeline_id || 'Direct Form'}
                </Text>
              </View>
              <Text style={[styles.tableCell, { flex: 1.8 }]}>{item.user}</Text>
              <Text style={[styles.tableCell, { flex: 1.4, color: COLORS.primary, fontFamily: 'monospace' }]}>{item.id_number || 'Pending AI'}</Text>
              <View style={{ flex: 1 }}>
                <View style={styles.statusBadge('NEEDS_REVIEW')}>
                  <Text style={styles.statusText('NEEDS_REVIEW')}>NEEDS REVIEW</Text>
                </View>
              </View>
              <View style={{flex: 1.1, alignItems: 'flex-end'}}>
                <TouchableOpacity style={styles.btnSmall} onPress={() => { setSelectedReview(item); setAiResult(item?.pipeline_results || null); setAiError(null); setReviewModalVisible(true); }}>
                  <Text style={styles.btnSmallText}>Review Face Match 🔍</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        ) : (
          <View style={{ alignItems: 'center', marginVertical: 28, gap: 10 }}>
            <Text style={{ textAlign: 'center', color: reviewFolderFilter === 'all' ? COLORS.success : '#64748b', fontWeight: '700' }}>
              {reviewFolderFilter === 'all'
                ? '✅ Manual review queue is clear! All applicants passed automated verification.'
                : '📭 No pending submissions inside this form folder yet.'}
            </Text>
            {reviewFolderFilter !== 'all' && reviewQueue.length > 0 && (
              <TouchableOpacity
                style={[styles.btnSmall, { backgroundColor: '#008080', paddingHorizontal: 14, paddingVertical: 8 }]}
                onPress={() => setReviewFolderFilter('all')}
              >
                <Text style={[styles.btnSmallText, { color: '#ffffff' }]}>
                  Show All Pending Reviews ({reviewQueue.length})
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  if (!isAuthenticated) {
    return (
      <SignInScreen
        portalName="eKYC Studio"
        portalRole="admin"
        defaultEmail="admin@zudoc.co"
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          setIsAuthenticated(true);
        }}
      />
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      
      {/* Modern Zudoc Enterprise Header */}
      <View style={styles.header}>
        {/* Left: Brand Identity */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {/* Official Zudoc Brand Logo */}
          <svg width="30" height="30" viewBox="0 0 43 42" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 9V2C0 0.895431 0.89543 0 2 0H33.4529C38.4418 0 42.4788 4.0581 42.4528 9.04694L42.3224 34.0417C42.2995 38.4437 38.7245 42 34.3225 42H2C0.895431 42 0 41.1046 0 40V31.7938C0 30.6341 0.403121 29.5105 1.14035 28.6153L13.4 13.7286C13.7799 13.2673 14.3462 13 14.9438 13H24.2974C25.5692 13 26.2639 14.4833 25.4498 15.4603L12.5 31H29C30.6569 31 32 29.6569 32 28V14C32 12.3431 30.6569 11 29 11H2C0.895431 11 0 10.1046 0 9Z" fill="#008080"/>
          </svg>

          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.headerLogo, { fontFamily: "'Rival Sans', 'Manrope', sans-serif", fontSize: 22, fontWeight: '800', color: '#0f172a', letterSpacing: -0.6 }]}>zudoc</Text>
            <View style={{ width: 1.5, height: 16, backgroundColor: '#cbd5e1', marginHorizontal: 10, borderRadius: 1 }} />
            <Text style={{ fontFamily: "'Manrope', sans-serif", fontSize: 14, fontWeight: '600', color: '#008080', letterSpacing: -0.2 }}>eKYC Studio</Text>
          </View>
        </View>

        {/* Center: Segmented Navigation Pill Tabs */}
        <View style={styles.navSegmentContainer}>
          <TouchableOpacity
            onPress={() => setActiveTab('dashboard')}
            style={[styles.navSegmentTab, activeTab === 'dashboard' && styles.navSegmentTabActive]}
          >
            <Text style={[styles.navSegmentText, activeTab === 'dashboard' && styles.navSegmentTextActive]}>
              Forms Studio
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setActiveTab('builder')}
            style={[styles.navSegmentTab, activeTab === 'builder' && styles.navSegmentTabActive]}
          >
            <Text style={[styles.navSegmentText, activeTab === 'builder' && styles.navSegmentTextActive]}>
              Pipeline Builder
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setActiveTab('links')}
            style={[styles.navSegmentTab, activeTab === 'links' && styles.navSegmentTabActive]}
          >
            <Text style={[styles.navSegmentText, activeTab === 'links' && styles.navSegmentTextActive]}>
              Manage Links
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => { setReviewFolderFilter('all'); setReviewNotice(''); setActiveTab('review'); }}
            style={[styles.navSegmentTab, activeTab === 'review' && styles.navSegmentTabActive]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[styles.navSegmentText, activeTab === 'review' && styles.navSegmentTextActive]}>
                Manual Review
              </Text>
              {reviewQueue.length > 0 && (
                <View style={{ backgroundColor: activeTab === 'review' ? '#008080' : '#f59e0b', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 10 }}>
                  <Text style={{ color: '#ffffff', fontSize: 10, fontWeight: '800' }}>{reviewQueue.length}</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* Right: Environment Status + Profile + Sign Out */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {/* Live System Indicator */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#16a34a' }} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803d' }}>Live Production</Text>
          </View>

          {/* User Profile Avatar */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, borderLeftWidth: 1, borderLeftColor: '#e2e8f0' }}>
            <View style={styles.gfAvatarCircle}>
              <Text style={styles.gfAvatarText}>
                {(currentUser?.email ? currentUser.email.charAt(0).toUpperCase() : 'S')}
              </Text>
            </View>
            <View style={{ maxWidth: 120 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#0f172a' }} numberOfLines={1}>
                {currentUser?.email ? currentUser.email.split('@')[0] : 'Administrator'}
              </Text>
            </View>
          </View>

          {/* Sign Out Button */}
          <TouchableOpacity 
            onPress={async () => {
              try {
                await signOut();
              } catch (e) {
                console.warn("Sign out error:", e);
              }
              setIsAuthenticated(false);
              setCurrentUser(null);
            }} 
            style={styles.signOutBtn}
          >
            <Text style={styles.signOutBtnText}>Sign Out ⎋</Text>
          </TouchableOpacity>
        </View>
      </View>

      {actionToast ? (
        <View style={{
          backgroundColor: '#0f172a',
          paddingHorizontal: 18,
          paddingVertical: 10,
          alignSelf: 'center',
          borderRadius: 10,
          marginTop: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          zIndex: 99999
        }}>
          <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '700' }}>{actionToast}</Text>
          <TouchableOpacity onPress={() => setActionToast('')}>
            <Text style={{ color: '#94a3b8', fontSize: 12, fontWeight: '700' }}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={activeTab === 'dashboard' ? styles.gfDashboardScroll : styles.scrollContent}>
          {activeTab === 'dashboard' && renderDashboard()}
          {activeTab === 'builder' && renderBuilder()}
          {activeTab === 'links' && renderManageLinks()}
          {activeTab === 'review' && renderReviewQueue()}
      </ScrollView>

      {/* Save & Publish Form Modal */}
      <Modal visible={modalVisible} transparent={true} animationType="fade">
          <View style={styles.modalOverlay}>
              <View style={[styles.modalContent, { maxWidth: 560 }]}>
                  {publishStep === 'ready' ? (
                    <View style={{ width: '100%', alignItems: 'center' }}>
                      <Text style={{ fontSize: 36, marginBottom: 8 }}>💾</Text>
                      <Text style={styles.modalTitle}>Form Saved Successfully!</Text>
                      <Text style={{ color: COLORS.textMuted, textAlign: 'center', marginBottom: 18, fontSize: 13, lineHeight: 18 }}>
                        Your questions and verification pipeline are saved to your dashboard. Publish this form to activate it and generate your live shareable link.
                      </Text>

                      {/* Summary Configuration Card */}
                      <View style={{
                        width: '100%',
                        backgroundColor: '#f8fafc',
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: '#e2e8f0',
                        padding: 16,
                        marginBottom: 20
                      }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                          <Text style={{ fontWeight: '700', fontSize: 16, color: '#1e293b', flex: 1, marginRight: 8 }} numberOfLines={1}>
                            {formTitle || 'Untitled form'}
                          </Text>
                          <View style={{ backgroundColor: '#fef3c7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: '#fde68a' }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#b45309' }}>🟡 Draft (Saved)</Text>
                          </View>
                        </View>

                        <View style={{ gap: 8 }}>
                          <Text style={{ fontSize: 12, color: '#64748b' }}>
                            📋 <Text style={{ fontWeight: '600', color: '#334155' }}>Custom Questions:</Text> {formFields.length} Field(s)
                          </Text>
                          <Text style={{ fontSize: 12, color: '#64748b' }}>
                            🛡️ <Text style={{ fontWeight: '600', color: '#334155' }}>Identity Modules:</Text> {pipeline.length > 0 ? pipeline.map(m => m.name).join(' ➔ ') : 'Direct form submission (No identity modules)'}
                          </Text>
                          <Text style={{ fontSize: 12, color: '#64748b' }}>
                            🆔 <Text style={{ fontWeight: '600', color: '#334155' }}>Pipeline ID:</Text> {currentPid}
                          </Text>
                        </View>
                      </View>

                      {/* Publish CTA Button */}
                      <TouchableOpacity
                        style={[styles.btn, { width: '100%', backgroundColor: '#008080', marginBottom: 10 }]}
                        onPress={publishForm}
                        testID="publish-now-btn"
                      >
                        <Text style={styles.btnText}>🚀 Publish Form Now</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.btnOutline, { width: '100%' }]}
                        onPress={() => setModalVisible(false)}
                      >
                        <Text style={styles.btnOutlineText}>Keep as Draft & Close</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={{ width: '100%', alignItems: 'center' }}>
                      <Text style={{ fontSize: 36, marginBottom: 8 }}>🎉</Text>
                      <Text style={styles.modalTitle}>Form Published & Live!</Text>
                      <Text style={{ color: COLORS.textMuted, textAlign: 'center', marginBottom: 14, fontSize: 13, lineHeight: 18 }}>
                        Your verification flow is officially published and live. Share this link with applicants to collect responses and execute your identity verification pipeline.
                      </Text>

                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 16 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#10b981' }} />
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#10b981' }}>Live & Accepting Submissions</Text>
                      </View>

                      {/* Clean Shareable Link Box */}
                      <View style={[styles.linkBox, { width: '100%', backgroundColor: '#f1f5f9', padding: 12, borderRadius: 6, borderWidth: 1, borderColor: '#cbd5e1', marginBottom: 16 }]}>
                        <Text
                          selectable={true}
                          style={[styles.linkText, { fontSize: 12, color: '#0f172a', wordBreak: 'break-all' }]}
                          onPress={() => copyToClipboard(generatedLink)}
                        >
                          {generatedLink}
                        </Text>
                      </View>
                      
                      <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginBottom: 12 }}>
                        <TouchableOpacity
                          style={[styles.btn, { flex: 1, backgroundColor: linkCopied ? '#059669' : '#008080', marginBottom: 0 }]}
                          onPress={() => copyToClipboard(generatedLink)}
                          testID="copy-link-btn"
                        >
                          <Text style={styles.btnText}>{linkCopied ? 'Copied! ✓' : '📋 Copy Share Link'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.btn, { flex: 1, backgroundColor: '#0f766e', marginBottom: 0 }]}
                          onPress={() => openGeneratedLink(generatedLink)}
                          testID="open-flow-btn"
                        >
                          <Text style={styles.btnText}>Open Flow 🚀</Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity style={[styles.btnOutline, { width: '100%' }]} onPress={() => setModalVisible(false)}>
                        <Text style={styles.btnOutlineText}>Done</Text>
                      </TouchableOpacity>
                    </View>
                  )}
              </View>
          </View>
      </Modal>

      {/* Pipeline Analytics & Applicant List Modal */}
      <Modal visible={pipelineDetailVisible} transparent={true} animationType="fade">
          <View style={styles.modalOverlay}>
              <View style={[styles.modalContent, { maxWidth: 960, maxHeight: '90vh', padding: 22, overflow: 'hidden' }]}>
                  {(() => {
                    const selectedPid = selectedPipeline?.pid;
                    const formSubmissions = recentVerifications.filter(v => {
                      if (!selectedPid) return true;
                      return (
                        v.pipeline_id === selectedPid ||
                        v.session_id?.includes(selectedPid) ||
                        v.rawRow?.metadata?.pipelineId === selectedPid ||
                        v.rawRow?.session_id?.includes(selectedPid)
                      );
                    });

                    return (
                      <View style={{ width: '100%' }}>
                        {/* Modal Header */}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', marginBottom: 14 }}>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                              <Text style={[styles.modalTitle, { textAlign: 'left', marginBottom: 0, fontSize: 18 }]}>
                                📁 Manage Form: {selectedPipeline?.name || selectedPipeline?.pid || 'Untitled Form'}
                              </Text>
                              <View style={{
                                backgroundColor: selectedPipeline?.status === 'published' ? '#ecfdf5' : '#fffbeb',
                                borderColor: selectedPipeline?.status === 'published' ? '#a7f3d0' : '#fde68a',
                                borderWidth: 1,
                                paddingHorizontal: 8,
                                paddingVertical: 2,
                                borderRadius: 6
                              }}>
                                <Text style={{ fontSize: 11, fontWeight: '700', color: selectedPipeline?.status === 'published' ? '#059669' : '#b45309' }}>
                                  {selectedPipeline?.status === 'published' ? '🟢 Live & Published' : '🟡 Draft'}
                                </Text>
                              </View>
                            </View>
                            <Text style={{ color: COLORS.textMuted, fontSize: 12, marginTop: 4 }}>
                              Pipeline ID: <Text style={{ fontFamily: 'monospace', fontWeight: '700', color: COLORS.primary }}>{selectedPipeline?.pid}</Text>
                              {Array.isArray(selectedPipeline?.modules) && selectedPipeline.modules.length > 0 && (
                                <Text> • Modules: {selectedPipeline.modules.join(', ')}</Text>
                              )}
                            </Text>
                          </View>
                          <TouchableOpacity
                            onPress={() => setPipelineDetailVisible(false)}
                            style={{ padding: 6, borderRadius: 6, backgroundColor: '#f1f5f9' }}
                          >
                            <Text style={{ fontSize: 16, color: '#64748b', fontWeight: 'bold' }}>✕</Text>
                          </TouchableOpacity>
                        </View>

                        {/* Form Quick Action & Share Bar */}
                        <View style={{
                          backgroundColor: '#f8fafc',
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: '#e2e8f0',
                          padding: 12,
                          width: '100%',
                          marginBottom: 18,
                          overflow: 'hidden'
                        }}>
                          <View style={{
                            flexDirection: width > 768 ? 'row' : 'column',
                            alignItems: width > 768 ? 'center' : 'flex-start',
                            justifyContent: 'space-between',
                            gap: 10
                          }}>
                            <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', marginBottom: 2 }}>
                                Candidate Verification Link
                              </Text>
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontFamily: 'monospace',
                                  color: COLORS.primary,
                                  ...(Platform.OS === 'web' ? { wordBreak: 'break-all', overflowWrap: 'anywhere' } : {})
                                }}
                                numberOfLines={1}
                              >
                                {selectedPipeline?.link || 'No link generated'}
                              </Text>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#10b981' }]}
                                onPress={() => exportSubmissionsToSheets(selectedPipeline, formSubmissions)}
                              >
                                <Text style={[styles.btnSmallText, { color: '#ffffff', fontWeight: '700' }]}>📊 Download as Sheets</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#008080' }]}
                                onPress={() => copyToClipboard(selectedPipeline?.link)}
                              >
                                <Text style={[styles.btnSmallText, { color: '#ffffff' }]}>📋 Copy Link</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#0284c7' }]}
                                onPress={() => openGeneratedLink(selectedPipeline?.link)}
                              >
                                <Text style={[styles.btnSmallText, { color: '#ffffff' }]}>🚀 Test Form</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#cbd5e1' }]}
                                onPress={() => { setPipelineDetailVisible(false); handleEditPipeline(selectedPipeline); }}
                              >
                                <Text style={[styles.btnSmallText, { color: '#334155' }]}>✏️ Edit in Builder</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#fef3c7', borderWidth: 1, borderColor: '#fde68a' }]}
                                onPress={() => {
                                  setPipelineDetailVisible(false);
                                  handleOpenManualReviewForPipeline(selectedPipeline);
                                }}
                              >
                                <Text style={[styles.btnSmallText, { color: '#b45309', fontWeight: '700' }]}>⚖️ Manual Review Queue</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        </View>

                        {/* Submissions List Header */}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Text style={{ fontSize: 14, fontWeight: '700', color: '#1e293b' }}>
                              👥 Submissions Received via Link ({formSubmissions.length})
                            </Text>
                            <TouchableOpacity
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                backgroundColor: '#f8fafc',
                                borderColor: '#cbd5e1',
                                borderWidth: 1,
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 6
                              }}
                              onPress={fetchSupabaseData}
                            >
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                                {refreshingData ? 'Syncing...' : '⟳ Refresh'}
                              </Text>
                            </TouchableOpacity>
                            {formSubmissions.length > 0 && (
                              <TouchableOpacity
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 5,
                                  backgroundColor: '#ecfdf5',
                                  borderColor: '#a7f3d0',
                                  borderWidth: 1,
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 6
                                }}
                                onPress={() => exportSubmissionsToSheets(selectedPipeline, formSubmissions)}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>📥 Download Sheets (.csv)</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <Text style={{ fontSize: 12, color: '#64748b' }}>
                            Pipeline ID: <Text style={{ fontWeight: '700', color: COLORS.primary }}>{selectedPipeline?.pid}</Text>
                          </Text>
                        </View>

                        {/* Submissions Table / Cards */}
                        <ScrollView style={{ width: '100%', maxHeight: 380 }}>
                          {formSubmissions.length === 0 ? (
                            <View style={{ padding: 28, alignItems: 'center', backgroundColor: '#f8fafc', borderRadius: 8, borderWidth: 1, borderColor: '#e2e8f0', marginVertical: 4 }}>
                              <Text style={{ fontSize: 30, marginBottom: 8 }}>📭</Text>
                              <Text style={{ fontSize: 14, fontWeight: '700', color: '#334155', marginBottom: 4 }}>
                                No submissions received for this form yet
                              </Text>
                              <Text style={{ fontSize: 12, color: '#64748b', textAlign: 'center', maxWidth: 440, marginBottom: 14 }}>
                                When candidates or employees fill out this form and attach documents, their submitted answers, photos, and verification results will show up here.
                              </Text>
                              <TouchableOpacity
                                style={[styles.btnSmall, { backgroundColor: '#008080', paddingHorizontal: 16 }]}
                                onPress={() => copyToClipboard(selectedPipeline?.link)}
                              >
                                <Text style={[styles.btnSmallText, { color: '#fff' }]}>📋 Copy Form Link to Share</Text>
                              </TouchableOpacity>
                            </View>
                          ) : (
                            <View style={{ width: '100%' }}>
                              <View style={styles.tableHeader}>
                                <Text style={[styles.tableCol, { flex: 1.6 }]}>Candidate Name / User</Text>
                                <Text style={[styles.tableCol, { flex: 1.2 }]}>Document / ID #</Text>
                                <Text style={[styles.tableCol, { flex: 1 }]}>Doc Type</Text>
                                <Text style={[styles.tableCol, { flex: 1.2 }]}>Pipeline Result</Text>
                                <Text style={[styles.tableCol, { flex: 1 }]}>Date</Text>
                                <Text style={[styles.tableCol, { flex: 1.5, textAlign: 'right' }]}>Actions</Text>
                              </View>

                              {formSubmissions.map((v, i) => (
                                <View style={[styles.tableRow, { alignItems: 'center' }]} key={v.id || i}>
                                  <View style={{ flex: 1.6 }}>
                                    <Text style={{ fontWeight: '700', color: '#0f172a', fontSize: 13 }} numberOfLines={1}>
                                      {v.user}
                                    </Text>
                                    <Text style={{ fontSize: 11, color: '#64748b', fontFamily: 'monospace' }}>
                                      {v.session_id ? v.session_id.substr(0, 18) : v.id}
                                    </Text>
                                  </View>

                                  <Text style={[styles.tableCell, { flex: 1.2, color: COLORS.primary, fontFamily: 'monospace' }]}>
                                    {v.id_number || 'Pending AI'}
                                  </Text>

                                  <Text style={[styles.tableCell, { flex: 1, fontWeight: '600' }]}>
                                    {v.doc_type || 'ID'}
                                  </Text>

                                  <View style={{ flex: 1.2 }}>
                                    <View style={styles.statusBadge(v.status === 'APPROVED' ? 'APPROVED' : (v.status === 'REJECTED' ? 'REJECTED' : 'NEEDS_REVIEW'))}>
                                      <Text style={styles.statusText(v.status === 'APPROVED' ? 'APPROVED' : (v.status === 'REJECTED' ? 'REJECTED' : 'NEEDS_REVIEW'))}>
                                        {v.status === 'APPROVED' ? '✓ APPROVED' : (v.status === 'REJECTED' ? '❌ REJECTED' : '⚖️ NEEDS REVIEW')}
                                      </Text>
                                    </View>
                                  </View>

                                  <Text style={[styles.tableCell, { flex: 1, fontSize: 11, color: '#64748b' }]}>
                                    {v.date}
                                  </Text>

                                  <View style={{ flex: 1.5, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                                    <TouchableOpacity
                                      style={[styles.btnSmall, { backgroundColor: '#008080' }]}
                                      onPress={() => {
                                        setSelectedReview(v);
                                        setAiResult(v?.pipeline_results || null);
                                        setAiError(null);
                                        setReviewModalVisible(true);
                                      }}
                                    >
                                      <Text style={[styles.btnSmallText, { color: '#ffffff' }]}>Results & Review 🔍</Text>
                                    </TouchableOpacity>
                                  </View>
                                </View>
                              ))}
                            </View>
                          )}
                        </ScrollView>

                        {/* Modal Footer */}
                        <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#e2e8f0', flexDirection: 'row', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
                          <TouchableOpacity style={styles.btnOutline} onPress={() => setPipelineDetailVisible(false)}>
                            <Text style={styles.btnOutlineText}>Close</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })()}
              </View>
          </View>
      </Modal>

      {/* Manual Review Inspector Modal */}
      <Modal visible={reviewModalVisible} transparent={true} animationType="fade">
          <View style={styles.modalOverlay}>
              <View style={[styles.modalContent, { maxWidth: 840, maxHeight: '90vh' }]}>
                  <Text style={styles.modalTitle}>Applicant Review & Verification: {selectedReview?.id}</Text>
                  <Text style={{color: COLORS.primary, fontWeight: '700', marginBottom: 16}}>
                    Applicant: {selectedReview?.user} ({selectedReview?.id_number})
                  </Text>

                  <ScrollView style={{ width: '100%' }} contentContainerStyle={{ paddingBottom: 8 }}>
                    {/* Form Answers section */}
                    {selectedReview?.answers && Object.entries(selectedReview.answers).filter(([k]) => !String(k).startsWith('__')).length > 0 && (
                      <View style={{backgroundColor: '#f8fafc', borderRadius: 8, padding: 12, marginBottom: 16, borderWidth: 1, borderColor: '#e2e8f0', width: '100%'}}>
                        <Text style={{fontWeight: '700', color: '#334155', marginBottom: 8, fontSize: 13}}>📝 Submitted Form Answers:</Text>
                        {Object.entries(selectedReview.answers).filter(([k]) => !String(k).startsWith('__')).map(([q, a], qi) => (
                          <View key={qi} style={{flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: '#f1f5f9'}}>
                            <Text style={{fontSize: 12, color: '#64748b', fontWeight: '600'}}>{q}:</Text>
                            <Text style={{fontSize: 12, color: '#0f172a', fontWeight: '500'}}>{Array.isArray(a) ? a.join(', ') : (a || '—')}</Text>
                          </View>
                        ))}
                      </View>
                    )}

                    {/* Dynamic Uploaded Proofs Section (renders ONLY proofs actually uploaded or configured for this form) */}
                    {(() => {
                      const proofs = Array.isArray(selectedReview?.uploaded_proofs) ? selectedReview.uploaded_proofs : [];
                      const hasExpectedSelfie = Boolean(selectedReview?.has_selfie_module);
                      const hasSelfieProof = proofs.some(p => p.kind === 'module_selfie') || Boolean(selectedReview?.live_holder_face_url);
                      const inspectableImageProof = Boolean(
                        selectedReview?.extracted_face_url ||
                        proofs.find(p => p.kind !== 'module_selfie' && p.dataUrl && (!p.mimeType || p.mimeType.startsWith('image/')))
                      );

                      const handleOpenProofFile = (proof) => {
                        if (!proof?.dataUrl || typeof window === 'undefined') return;
                        try {
                          const link = document.createElement('a');
                          link.href = proof.dataUrl;
                          link.download = proof.fileName || 'uploaded_proof';
                          link.target = '_blank';
                          document.body.appendChild(link);
                          link.click();
                          document.body.removeChild(link);
                        } catch (e) {
                          window.open(proof.dataUrl, '_blank');
                        }
                      };

                      return (
                        <View style={{ width: '100%', marginBottom: 16 }}>
                          <Text style={{fontWeight: '700', color: '#334155', marginBottom: 10, fontSize: 13}}>
                            📎 Submitted Proofs & Attachments ({proofs.length})
                          </Text>

                          {proofs.length > 0 ? (
                            <View style={{flexDirection: width > 768 ? 'row' : 'column', flexWrap: 'wrap', gap: 12, width: '100%'}}>
                              {proofs.map((proof, pIdx) => {
                                const refUrl = proof.dataUrl || '';
                                const isImage = Boolean(
                                  refUrl && (
                                    proof.mimeType?.startsWith('image/') ||
                                    refUrl.startsWith('data:image/') ||
                                    (!proof.mimeType && !/\.pdf(\?|$)/i.test(proof.fileName || refUrl))
                                  )
                                );
                                const kindLabel = proof.kind === 'module_selfie'
                                  ? 'Live Selfie'
                                  : (proof.kind === 'question_file' ? 'Uploaded Proof' : 'ID Document');
                                return (
                                  <View
                                    key={proof.id || `proof-${pIdx}`}
                                    style={{
                                      flex: 1,
                                      minWidth: width > 768 ? 220 : '100%',
                                      borderWidth: 1,
                                      borderColor: COLORS.border,
                                      borderRadius: 12,
                                      padding: 12,
                                      alignItems: 'center',
                                      backgroundColor: '#ffffff'
                                    }}
                                  >
                                    <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginBottom: 8, gap: 6}}>
                                      <Text style={{fontWeight: '700', color: '#1e293b', fontSize: 13, flex: 1}} numberOfLines={1}>
                                        {proof.label || `Proof ${pIdx + 1}`}
                                      </Text>
                                      <View style={{backgroundColor: '#f0fdfa', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: '#ccfbf1'}}>
                                        <Text style={{fontSize: 10, fontWeight: '700', color: COLORS.primary}}>{kindLabel}</Text>
                                      </View>
                                    </View>

                                    {isImage && refUrl ? (
                                      <SignedAssetImage file={refUrl} style={{ width: 200, height: 140, borderRadius: 8 }} placeholderText={proof.label || 'Uploaded Image'} />
                                    ) : (
                                      <View style={{width: '100%', minHeight: 110, backgroundColor: '#f8fafc', borderRadius: 8, borderWidth: 1, borderColor: '#e2e8f0', justifyContent: 'center', alignItems: 'center', padding: 12}}>
                                        <Text style={{fontSize: 28, marginBottom: 6}}>📄</Text>
                                        <Text style={{color: '#334155', fontSize: 12, fontWeight: '600', textAlign: 'center'}} numberOfLines={2}>
                                          {proof.fileName || 'Attached File'}
                                        </Text>
                                        {proof.size ? (
                                          <Text style={{color: '#64748b', fontSize: 11, marginTop: 2}}>
                                            {Math.max(1, Math.round(proof.size / 1024))} KB
                                          </Text>
                                        ) : null}
                                      </View>
                                    )}

                                    {proof.fileName ? (
                                      <Text style={{fontSize: 11, color: '#64748b', marginTop: 6}} numberOfLines={1}>
                                        {proof.fileName}
                                      </Text>
                                    ) : null}

                                    {refUrl && Platform.OS === 'web' && (
                                      <TouchableOpacity
                                        style={{marginTop: 8, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 6, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#cbd5e1'}}
                                        onPress={() => handleOpenProofFile(proof)}
                                      >
                                        <Text style={{fontSize: 11, fontWeight: '600', color: '#0f172a'}}>Download / View Full Proof</Text>
                                      </TouchableOpacity>
                                    )}
                                  </View>
                                );
                              })}
                            </View>
                          ) : (
                            <View style={{backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, padding: 16, alignItems: 'center'}}>
                              <Text style={{fontSize: 13, fontWeight: '600', color: '#475569'}}>
                                No document or file proofs were attached for this submission.
                              </Text>
                            </View>
                          )}

                          {hasExpectedSelfie && !hasSelfieProof && (
                            <View style={{marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a'}}>
                              <Text style={{fontSize: 12, color: '#92400e', fontWeight: '600'}}>
                                ⚠️ Live selfie was configured in this pipeline, but no webcam capture was saved with this submission.
                              </Text>
                            </View>
                          )}

                          {/* Local AI Execution Button (only shown when an inspectable image proof was provided) */}
                          {inspectableImageProof && (
                            <View style={{width: '100%', marginTop: 14, alignItems: 'center'}}>
                              <TouchableOpacity
                                style={[styles.btn, { backgroundColor: isAiRunning ? '#9333ea' : '#008080', width: '100%', paddingVertical: 12, justifyContent: 'center', alignItems: 'center' }]}
                                onPress={runLocalAiVerification}
                                disabled={isAiRunning}
                              >
                                {isAiRunning ? (
                                  <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
                                    <ActivityIndicator size="small" color="#fff" />
                                    <Text style={[styles.btnText, {fontWeight: '700'}]}>
                                      {hasSelfieProof ? 'Running Local OCR & ArcFace Face Match...' : 'Running Local OCR Extraction...'}
                                    </Text>
                                  </View>
                                ) : (
                                  <Text style={[styles.btnText, {fontWeight: '700'}]}>
                                    {hasSelfieProof ? '⚡ Run Local AI Verification (OCR & Face Match)' : '⚡ Run Local OCR Extraction'}
                                  </Text>
                                )}
                              </TouchableOpacity>
                            </View>
                          )}
                        </View>
                      );
                    })()}

                    {/* AI Engine Results / Error Display */}
                    {aiError && (
                      <View style={{width: '100%', backgroundColor: '#fef2f2', borderColor: '#fca5a5', borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 16}}>
                        <Text style={{color: '#b91c1c', fontWeight: '700', fontSize: 13}}>⚠️ Local AI Engine Notice:</Text>
                        <Text style={{color: '#ef4444', fontSize: 12, marginTop: 4}}>{aiError}</Text>
                      </View>
                    )}

                    {aiResult && (
                      <View style={{width: '100%', backgroundColor: '#f0fdf4', borderColor: '#86efac', borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 16}}>
                        <Text style={{color: '#166534', fontWeight: '700', fontSize: 14, marginBottom: 8}}>✅ Local AI Verification Completed</Text>
                        <View style={{flexDirection: width > 768 ? 'row' : 'column', gap: 12}}>
                          <View style={{flex: 1}}>
                            <Text style={{fontWeight: '700', fontSize: 12, color: '#334155'}}>📑 Extracted Document Details (OCR):</Text>
                            <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>Type: <Text style={{fontWeight: '600', color: '#0f172a'}}>{aiResult.docType}</Text></Text>
                            <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>ID #: <Text style={{fontWeight: '700', color: '#008080', fontFamily: 'monospace'}}>{aiResult.ocrFields?.id_number || aiResult.ocrFields?.pan_number || aiResult.ocrFields?.aadhaar_number || aiResult.ocrFields?.dl_number || 'Not Detected'}</Text></Text>
                            {aiResult.ocrFields?.name && <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>Name: <Text style={{fontWeight: '600', color: '#0f172a'}}>{aiResult.ocrFields.name}</Text></Text>}
                            {aiResult.ocrFields?.dob && <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>DOB: <Text style={{fontWeight: '600', color: '#0f172a'}}>{aiResult.ocrFields.dob}</Text></Text>}
                            {aiResult.ocrConfidence !== null && aiResult.ocrConfidence !== undefined && <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>OCR Confidence: <Text style={{fontWeight: '600', color: '#0f172a'}}>{aiResult.ocrConfidence}%</Text></Text>}
                          </View>
                          <View style={{flex: 1}}>
                            <Text style={{fontWeight: '700', fontSize: 12, color: '#334155'}}>👤 Biometric Face Match:</Text>
                            {aiResult.faceMatchVerified === null ? (
                              <Text style={{fontSize: 12, color: '#64748b', marginTop: 2}}>
                                Not Requested (No live selfie in this form)
                              </Text>
                            ) : (
                              <>
                                <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>Biometric Status: <Text style={{fontWeight: '700', color: aiResult.faceMatchVerified ? '#16a34a' : '#dc2626'}}>{aiResult.faceMatchVerified ? '✓ MATCH VERIFIED' : '❌ UNMATCHED'}</Text></Text>
                                <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>Confidence Score: <Text style={{fontWeight: '700', color: '#0f172a'}}>{aiResult.similarityScore}</Text></Text>
                                <Text style={{fontSize: 12, color: '#475569', marginTop: 2}}>Liveness Check: <Text style={{fontWeight: '600', color: aiResult.livenessPassed ? '#16a34a' : '#64748b'}}>{aiResult.livenessPassed ? '✓ Passed' : '—'}</Text></Text>
                              </>
                            )}
                          </View>
                        </View>
                        {Array.isArray(aiResult.rawText) && aiResult.rawText.length > 0 && (
                          <View style={{marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#bbf7d0'}}>
                            <Text style={{fontWeight: '700', fontSize: 11, color: '#166534', marginBottom: 4}}>Raw Extracted Text ({aiResult.rawText.length} lines):</Text>
                            <Text style={{fontSize: 11, color: '#334155', fontFamily: 'monospace'}} numberOfLines={6}>
                              {aiResult.rawText.join(' | ')}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}
                  </ScrollView>

                  {/* Actions: Approve / Reject / Close */}
                  <View style={{flexDirection: 'row', gap: 16, width: '100%', paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9'}}>
                      <TouchableOpacity style={[styles.btnOutline, {borderColor: COLORS.danger}]} onPress={() => handleReviewAction('REJECT', selectedReview)}>
                          <Text style={[styles.btnOutlineText, {color: COLORS.danger}]}>Reject Applicant</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.btn, {backgroundColor: '#10b981'}]} onPress={() => handleReviewAction('APPROVE', selectedReview)}>
                          <Text style={styles.btnText}>Approve Applicant</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.btnOutline, {marginLeft: 'auto'}]} onPress={() => {setReviewModalVisible(false); setSelectedReview(null); setAiResult(null); setAiError(null);}}>
                          <Text style={styles.btnOutlineText}>Close</Text>
                      </TouchableOpacity>
                  </View>
              </View>
          </View>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#dadce0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 10,
    elevation: 2,
    zIndex: 100,
  },
  headerLogo: {
    fontSize: 20,
    fontWeight: '700',
    color: '#202124',
    letterSpacing: -0.2,
  },
  profileBtn: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  profileBtnText: {
    color: '#fff',
    fontWeight: '600',
  },
  scrollContent: {
    padding: width > 768 ? 40 : 16,
    maxWidth: 1200,
    alignSelf: 'center',
    width: '100%',
  },
  hero: {
      marginBottom: 32,
  },
  heroTitle: {
      fontSize: 32,
      fontWeight: '800',
      color: COLORS.textMain,
      marginBottom: 8,
  },
  heroSubtitle: {
      fontSize: 16,
      color: COLORS.textMuted,
  },
  statsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 40,
    flexWrap: 'wrap',
  },
  statCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 24,
    width: width > 768 ? '31%' : '100%',
    marginBottom: width > 768 ? 0 : 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statTitle: {
    fontSize: 14,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  statValue: {
    fontSize: 36,
    fontWeight: '800',
    color: COLORS.primary,
    marginTop: 8,
  },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 32,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardHeader: {
    marginBottom: 20,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: COLORS.textMain,
    marginBottom: 16,
  },
  tableHeader: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingBottom: 12,
    marginBottom: 12,
  },
  tableCol: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textMuted,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tableCell: {
    fontSize: 14,
    color: COLORS.textMain,
  },
  statusBadge: (status) => ({
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: status === 'APPROVED' ? '#dcfce7' : status === 'REJECTED' ? '#fee2e2' : '#fef9c3',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  }),
  statusText: (status) => ({
    fontSize: 12,
    fontWeight: '700',
    color: status === 'APPROVED' ? '#166534' : status === 'REJECTED' ? '#991b1b' : '#854d0e',
  }),
  moduleItem: {
      backgroundColor: '#fff',
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 16,
      borderRadius: 12,
      marginBottom: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
  },
  moduleName: {
      fontWeight: '700',
      color: COLORS.textMain,
      marginBottom: 4,
  },
  moduleDesc: {
      fontSize: 12,
      color: COLORS.textMuted,
  },
  pipelineCanvas: {
      minHeight: 300,
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: COLORS.border,
      borderRadius: 16,
      padding: 20,
      backgroundColor: 'rgba(248, 250, 252, 0.5)',
      alignItems: 'stretch',
      justifyContent: 'flex-start',
  },
  canvasEmpty: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 260,
  },
  pipelineNodeDragging: {
      opacity: 0.3,
  },
  dropIndicator: {
      width: '100%',
      height: 3,
      borderRadius: 2,
      backgroundColor: COLORS.primary,
      marginVertical: 2,
  },
  dragGrip: {
      paddingHorizontal: 4,
      paddingVertical: 4,
  },
  dragGripDots: {
      fontSize: 16,
      color: '#c0ccd8',
  },
  stepBadge: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: COLORS.primaryLight,
      alignItems: 'center',
      justifyContent: 'center',
  },
  stepBadgeText: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.primary,
  },
  removeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(239,68,68,0.08)',
  },
  removeBtnText: {
      color: COLORS.danger,
      fontSize: 18,
      fontWeight: 'bold',
  },
  pipelineNode: {
      backgroundColor: '#fff',
  },
  pipelineNodeText: {
      fontWeight: '700',
      color: COLORS.primary,
  },
  pipelineConnector: {
      width: 2,
      height: 24,
      backgroundColor: COLORS.primaryLight,
      marginVertical: 4,
  },
  actionArea: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginTop: 24,
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingTop: 24,
  },
  btn: {
      backgroundColor: COLORS.primary,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 24,
  },
  btnText: {
      color: '#fff',
      fontWeight: '700',
      textAlign: 'center',
  },
  btnOutline: {
      backgroundColor: '#fff',
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 24,
      marginRight: 12,
  },
  btnOutlineText: {
      color: COLORS.textMuted,
      fontWeight: '700',
  },
  btnSmall: {
      backgroundColor: COLORS.primaryLight,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 16,
  },
  btnSmallText: {
      color: COLORS.primary,
      fontWeight: '700',
      fontSize: 12,
  },
  modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.4)',
      justifyContent: 'center',
      alignItems: 'center',
  },
  modalContent: {
      backgroundColor: '#fff',
      borderRadius: 24,
      padding: 32,
      width: '90%',
      maxWidth: 520,
      alignItems: 'center',
      overflow: 'hidden',
  },
  modalTitle: {
      fontSize: 24,
      fontWeight: '800',
      color: COLORS.textMain,
      marginBottom: 12,
  },
  linkBox: {
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 14,
      borderRadius: 12,
      width: '100%',
      maxWidth: '100%',
      marginBottom: 20,
      overflow: 'hidden',
  },
  linkText: {
      color: COLORS.primary,
      fontFamily: 'monospace',
      fontSize: 12,
      textAlign: 'left',
      lineHeight: 18,
      width: '100%',
      maxWidth: '100%',
      ...(Platform.OS === 'web' ? {
          wordBreak: 'break-all',
          overflowWrap: 'anywhere',
          whiteSpace: 'pre-wrap',
          userSelect: 'all',
          cursor: 'pointer',
      } : {}),
  },
  signOutBtn: {
      backgroundColor: 'rgba(239, 68, 68, 0.2)',
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.4)',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      marginLeft: 10,
  },
  signOutBtnText: {
      color: '#fca5a5',
      fontSize: 12,
      fontWeight: '700',
  },
  // --- Modern Zudoc Enterprise Navigation & Dashboard Styles ---
  navSegmentContainer: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    padding: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  navSegmentTab: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 8,
    cursor: 'pointer',
  },
  navSegmentTabActive: {
    backgroundColor: '#ffffff',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.08)',
  },
  navSegmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748b',
    fontFamily: "'Manrope', sans-serif",
  },
  navSegmentTextActive: {
    color: '#008080',
    fontWeight: '700',
  },
  zudocDashboardRoot: {
    maxWidth: 1280,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: width > 768 ? 28 : 16,
    paddingVertical: 28,
  },
  zdTopHeaderBar: {
    flexDirection: width > 768 ? 'row' : 'column',
    justifyContent: 'space-between',
    alignItems: width > 768 ? 'flex-end' : 'flex-start',
    gap: 16,
    marginBottom: 24,
  },
  zdPulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#008080',
  },
  zdHeaderOverline: {
    fontSize: 11,
    fontWeight: '800',
    color: '#008080',
    letterSpacing: 0.8,
  },
  zdHeaderTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: -0.6,
  },
  zdHeaderDescription: {
    fontSize: 14,
    color: '#64748b',
    marginTop: 4,
    maxWidth: 600,
  },
  zdHeaderActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  zdPrimaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#008080',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    boxShadow: '0 4px 14px rgba(0, 128, 128, 0.25)',
    cursor: 'pointer',
  },
  zdPrimaryActionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: "'Manrope', sans-serif",
  },
  zdSecondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    cursor: 'pointer',
  },
  zdSecondaryActionBtnText: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: '600',
    fontFamily: "'Manrope', sans-serif",
  },
  zdMetricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    marginBottom: 24,
  },
  zdMetricCard: {
    flex: 1,
    minWidth: 200,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    justifyContent: 'space-between',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)',
  },
  zdMetricCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  zdMetricCardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748b',
    letterSpacing: 0.5,
  },
  zdMetricIconBox: {
    width: 28,
    height: 28,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zdMetricCardValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0f172a',
    marginBottom: 2,
    fontFamily: "'Manrope', sans-serif",
  },
  zdMetricCardSub: {
    fontSize: 11,
    color: '#94a3b8',
  },
  zdPanelCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: width > 768 ? 22 : 16,
    marginBottom: 24,
    boxShadow: '0 2px 10px rgba(0, 0, 0, 0.02)',
  },
  zdPanelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  zdPanelTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0f172a',
  },
  zdPanelSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
  },
  zdBlueprintGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  zdBlueprintCard: {
    flex: 1,
    minWidth: 230,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    cursor: 'pointer',
    justifyContent: 'space-between',
  },
  zdBlueprintIcon: {
    width: 38,
    height: 38,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  zdBlueprintTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 4,
  },
  zdBlueprintDesc: {
    fontSize: 12,
    color: '#64748b',
    lineHeight: 18,
    marginBottom: 12,
    height: 36,
  },
  zdBlueprintTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  zdBlueprintTag: {
    backgroundColor: '#ffffff',
    color: '#475569',
    fontSize: 10,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  zdBlueprintFooter: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
  },
  zdBlueprintCta: {
    fontSize: 12,
    fontWeight: '700',
    color: '#008080',
  },
  zdDirectoryToolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 18,
  },
  zdFilterTabsGroup: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    padding: 3,
    borderRadius: 8,
  },
  zdFilterTab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    cursor: 'pointer',
  },
  zdFilterTabActive: {
    backgroundColor: '#ffffff',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.08)',
  },
  zdFilterTabText: {
    fontSize: 12,
    color: '#64748b',
    fontWeight: '600',
  },
  zdFilterTabTextActive: {
    color: '#008080',
    fontWeight: '700',
  },
  zdDirectorySearchWrap: {
    flex: 1,
    minWidth: 200,
    maxWidth: 360,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 36,
  },
  zdDirectorySearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0f172a',
    outlineStyle: 'none',
    fontFamily: "'Manrope', sans-serif",
  },
  zdSortButton: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#ffffff',
    cursor: 'pointer',
  },
  zdSortButtonText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '600',
  },
  zdViewToggle: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    padding: 3,
    borderRadius: 8,
  },
  zdViewBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    cursor: 'pointer',
  },
  zdViewBtnActive: {
    backgroundColor: '#ffffff',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.08)',
  },
  zdCardGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  zdEnterpriseCard: {
    flex: 1,
    minWidth: 300,
    maxWidth: width > 1200 ? 380 : undefined,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.03)',
  },
  zdCardStripe: {
    height: 4,
    width: '100%',
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
  },
  zdCardInner: {
    padding: 18,
    position: 'relative',
  },
  zdCardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  zdCardHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    letterSpacing: -0.2,
  },
  zdCardPidText: {
    fontSize: 11,
    color: '#64748b',
    fontFamily: 'monospace',
  },
  zdCardDateText: {
    fontSize: 11,
    color: '#94a3b8',
  },
  zdPillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
  },
  zdPillBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  zdStagesContainer: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  zdStagesLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: '#94a3b8',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  zdStagesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  zdStageTag: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  zdStageTagText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '500',
  },
  zdStageTagActive: {
    borderColor: 'rgba(0, 128, 128, 0.3)',
    backgroundColor: 'rgba(0, 128, 128, 0.05)',
  },
  zdStageTagActiveText: {
    fontSize: 11,
    color: '#008080',
    fontWeight: '700',
  },
  zdSubmissionBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 128, 128, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(0, 128, 128, 0.15)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginBottom: 14,
    cursor: 'pointer',
  },
  zdSubmissionBannerText: {
    fontSize: 12,
    color: '#1e293b',
    fontWeight: '600',
  },
  zdCardFooterActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 12,
  },
  zdCardSecondaryBtn: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    cursor: 'pointer',
  },
  zdCardSecondaryBtnText: {
    color: '#0f172a',
    fontSize: 12,
    fontWeight: '600',
  },
  zdCardPrimaryBtn: {
    flex: 1,
    backgroundColor: '#008080',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    cursor: 'pointer',
  },
  zdCardPrimaryBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  zdCardMoreBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  zdCardMoreBtnActive: {
    backgroundColor: 'rgba(0, 128, 128, 0.08)',
    borderColor: '#008080',
  },
  zdCardMoreBtnText: {
    fontSize: 14,
    color: '#475569',
    fontWeight: '900',
    letterSpacing: 1.5,
    lineHeight: 14,
    textAlign: 'center',
  },
  zdCardMoreBtnTextActive: {
    color: '#008080',
  },
  zdMenuBackdrop: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 99990,
    backgroundColor: 'transparent',
    cursor: 'default',
  },
  zdMenuDropdown: {
    position: 'absolute',
    top: 38,
    right: 0,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    boxShadow: '0 12px 30px -4px rgba(15, 23, 42, 0.16), 0 4px 12px -2px rgba(15, 23, 42, 0.08)',
    paddingVertical: 8,
    width: 250,
    zIndex: 100000,
    elevation: 100000,
  },
  zdMenuHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 4,
  },
  zdMenuHeaderText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  zdMenuHeaderSub: {
    fontSize: 10,
    color: '#64748b',
    fontFamily: 'monospace',
    fontWeight: '600',
  },
  zdMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginHorizontal: 6,
    borderRadius: 8,
    gap: 10,
    cursor: 'pointer',
  },
  zdMenuIconBox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zdMenuItemTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  zdMenuItemSub: {
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 1,
  },
  zdMenuDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 4,
    marginHorizontal: 8,
  },
  zdTableWrapper: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'visible',
  },
  zdTableHeader: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
  },
  zdTableTh: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  zdTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    position: 'relative',
    backgroundColor: '#ffffff',
  },
  zdTableIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 128, 128, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zdTableTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  zdTablePid: {
    fontSize: 11,
    color: '#64748b',
    fontFamily: 'monospace',
  },
  zdTableSubText: {
    fontSize: 12,
    color: '#64748b',
  },
  zdListManageBtn: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 7,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  zdListManageBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  zdListLaunchBtn: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 7,
    backgroundColor: '#008080',
  },
  zdListLaunchBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  zdEmptyState: {
    padding: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zdEmptyIconBox: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  zdEmptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 6,
  },
  zdEmptySub: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    maxWidth: 440,
    marginBottom: 18,
  },
  gfDashboardScroll: {
    padding: 0,
    width: '100%',
  },
  gfMenuBtn: {
    padding: 8,
    borderRadius: 20,
    cursor: 'pointer',
  },
  gfSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f1f3f4',
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 44,
    flex: 1,
    maxWidth: 520,
    marginHorizontal: 16,
  },
  gfSearchInput: {
    flex: 1,
    fontSize: 15,
    color: '#202124',
    outlineStyle: 'none',
  },
  gfTabBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  gfTabBtnActive: {
    backgroundColor: 'rgba(0, 128, 128, 0.1)',
  },
  gfTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#5f6368',
  },
  gfTabTextActive: {
    color: '#008080',
  },
  gfAppsBtn: {
    padding: 8,
    borderRadius: 20,
  },
  gfAvatarCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#008080',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gfAvatarText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  // --- Google Forms-Style Field & Pipeline Builder Styles ---
  fbTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    paddingTop: 10,
  },
  fbBackBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: '#f1f3f4',
    cursor: 'pointer',
  },
  fbHeaderCard: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dadce0',
    overflow: 'hidden',
    boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
  },
  fbHeaderStripe: {
    height: 10,
    backgroundColor: '#008080',
    width: '100%',
  },
  fbHeaderBody: {
    padding: 24,
  },
  fbTitleInput: {
    fontSize: 28,
    fontWeight: '700',
    color: '#202124',
    borderBottomWidth: 1,
    borderBottomColor: '#dadce0',
    paddingBottom: 8,
    marginBottom: 12,
    outlineStyle: 'none',
  },
  fbDescInput: {
    fontSize: 14,
    color: '#5f6368',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f3f4',
    paddingVertical: 6,
    outlineStyle: 'none',
  },
  fbFieldCard: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dadce0',
    position: 'relative',
    overflow: 'hidden',
    boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
  },
  fbFieldCardActive: {
    borderColor: '#008080',
    borderWidth: 2,
    boxShadow: '0 2px 8px rgba(0, 128, 128, 0.15)',
  },
  fbActiveStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    width: 6,
    backgroundColor: '#008080',
    zIndex: 2,
  },
  fbFieldCardContent: {
    padding: 20,
  },
  fbFieldRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    marginBottom: 16,
  },
  fbQuestionInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    color: '#202124',
    backgroundColor: '#f8f9fa',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 4,
    borderBottomWidth: 2,
    borderBottomColor: '#008080',
    outlineStyle: 'none',
  },
  fbTypeSelectorWrap: {
    minWidth: 180,
  },
  fbAnswerArea: {
    paddingVertical: 12,
    marginBottom: 16,
  },
  fbMockShortAnswer: {
    borderBottomWidth: 1,
    borderBottomColor: '#dadce0',
    borderStyle: 'dotted',
    width: '50%',
    paddingVertical: 8,
  },
  fbMockParagraph: {
    borderBottomWidth: 1,
    borderBottomColor: '#dadce0',
    borderStyle: 'dotted',
    width: '80%',
    paddingVertical: 16,
  },
  fbOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  fbOptionInput: {
    flex: 1,
    fontSize: 14,
    color: '#202124',
    borderBottomWidth: 1,
    borderBottomColor: '#dadce0',
    paddingVertical: 6,
    outlineStyle: 'none',
  },
  fbAddOptionBtn: {
    paddingVertical: 6,
    paddingHorizontal: 8,
    alignSelf: 'flex-start',
    cursor: 'pointer',
  },
  fbMockDate: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#dadce0',
    borderRadius: 4,
    width: '40%',
    backgroundColor: '#f8f9fa',
  },
  fbMockFileUpload: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#dadce0',
    borderStyle: 'dashed',
    borderRadius: 6,
    backgroundColor: '#f8f9fa',
    alignItems: 'center',
  },
  fbFieldFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderTopWidth: 1,
    borderTopColor: '#f1f3f4',
    paddingTop: 14,
    gap: 14,
  },
  fbToolBtn: {
    padding: 8,
    borderRadius: 20,
    cursor: 'pointer',
  },
  fbToolDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#dadce0',
    marginHorizontal: 4,
  },
  fbSwitchTrack: {
    width: 36,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#dadce0',
    justifyContent: 'center',
    paddingHorizontal: 2,
    cursor: 'pointer',
  },
  fbSwitchTrackActive: {
    backgroundColor: '#008080',
  },
  fbSwitchThumb: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
  },
  fbSwitchThumbActive: {
    alignSelf: 'flex-end',
  },
  fbAddBar: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: 14,
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dadce0',
    boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
  },
  fbAddPrimaryBtn: {
    backgroundColor: '#008080',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 6,
    cursor: 'pointer',
  },
  fbChipBtn: {
    backgroundColor: '#f1f3f4',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    cursor: 'pointer',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  fbChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3c4043',
  },
  fbPipelineSection: {
    marginTop: 32,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dadce0',
    padding: 20,
    boxShadow: '0 2px 6px rgba(0,0,0,0.08)',
  },
  fbPipelineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f3f4',
  },
  fbPipelineTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#202124',
  },
  fbBadgeCount: {
    backgroundColor: 'rgba(0, 128, 128, 0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(0, 128, 128, 0.3)',
  },
  fbBadgeCountText: {
    color: '#008080',
    fontSize: 12,
    fontWeight: '700',
  },
  fbFixedFlowStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderLeftWidth: 4,
    borderLeftColor: '#008080',
    borderRadius: 8,
    padding: 12,
  },
  fbFixedStepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#008080',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fbBottomActionCard: {
    marginTop: 28,
    padding: 20,
    backgroundColor: '#ffffff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#dadce0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
  },
  dragGrip: {
    cursor: 'grab',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: '#f1f5f9',
  },
  dropIndicator: {
    height: 4,
    backgroundColor: '#008080',
    borderRadius: 2,
    marginVertical: 6,
    width: '100%',
  },
  pipelineNodeDragging: {
    opacity: 0.45,
  },
});

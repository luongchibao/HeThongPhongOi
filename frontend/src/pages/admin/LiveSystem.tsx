import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import clsx from "clsx";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Filter,
  GitBranch,
  Globe,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  OctagonX,
  Phone,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { DashboardLayout } from "../../components/Dashboard";
import { RoomPhoto } from "../../components/ListingCard";
import { Badge, Button, Spinner, useToast } from "../../components/ui";
import { api, getToken } from "../../lib/api";
import { fullVnd, num, shortVnd, timeAgo } from "../../lib/format";

type ArchNodeMeta = {
  id: string;
  step?: string;
  step_index?: number;
  title: string;
  subtitle: string;
  module?: string;
  category: "collect" | "filter" | "ml" | "llm" | "rule" | "gate" | "output" | "warning" | "blocked";
  x?: number;
  y?: number;
};

type ArchEdgeMeta = {
  id: string;
  source: string;
  target: string;
  label: string;
};

type TraceStep = {
  node_id: string;
  step_index?: number;
  status: "idle" | "running" | "passed" | "warning" | "blocked" | "branched";
  latency_ms?: number;
  input_label?: string;
  output_label?: string;
  summary?: string;
  highlights?: string[];
  detail?: Record<string, unknown>;
};

type PostPreview = {
  source_name: string;
  url: string;
  title_hint: string;
  raw_text: string;
  images: string[];
};

type ExtractedVisual = {
  title?: string;
  price?: number;
  area?: number | null;
  district?: string;
  street?: string | null;
  address?: string;
  room_type?: string;
  room_type_label?: string;
  amenities?: string[];
  amenity_labels?: string[];
  contact_phone?: string | null;
  phone_formatted?: string | null;
  masked_phone?: string | null;
  contact_name?: string | null;
  has_zalo?: boolean;
  zalo_status?: string;
  engine?: string;
  ai_mid_price?: number;
  ai_low_price?: number;
  ai_high_price?: number;
  monthly_total?: number;
  risk_score?: number;
  risk_level?: string;
  risk_reasons?: string[];
  quality_score?: number;
  reason?: string;
  intent?: string;
  llm_raw?: Record<string, unknown> | null;
};

type LiveTrace = {
  trace_id: string;
  started_at: string;
  total_ms: number;
  final_outcome: string;
  listing_id: number | null;
  preview: PostPreview;
  extracted_visual: ExtractedVisual;
  active_edges?: string[];
  steps: TraceStep[];
};

type LiveSystemState = {
  services: { elasticsearch: boolean; llm: boolean; llm_model: string; active_label?: string; queue: string };
  stats_24h: {
    collected: number;
    valid: number;
    merged: number;
    filtered: number;
    active_listings: number;
    moderation_queue: number;
    high_risk_hidden?: number;
  };
  crawlable_sources: Array<{ id: number; name: string; connector_type?: string; source_group: string; active_listings: number }>;
  nodes: ArchNodeMeta[];
  edges: ArchEdgeMeta[];
  recent_traces: LiveTrace[];
};

type FlowNodeData = ArchNodeMeta & {
  liveStatus: TraceStep["status"];
  latencyMs?: number;
  liveSummary?: string;
  outputLabel?: string;
  selectedNode: boolean;
  dimmed: boolean;
};

const STEP_TRACK: Array<{ idx: number; nodeId: string; short: string }> = [
  { idx: 1, nodeId: "crawler", short: "Quét bài" },
  { idx: 2, nodeId: "preprocess", short: "Tiền lọc" },
  { idx: 3, nodeId: "ml_gate", short: "ML CPU" },
  { idx: 4, nodeId: "muse_llm", short: "Muse AI" },
  { idx: 5, nodeId: "rule_verify", short: "Hậu kiểm" },
  { idx: 6, nodeId: "dedupe", short: "Khử trùng" },
  { idx: 7, nodeId: "pricing_ai", short: "Định giá" },
  { idx: 8, nodeId: "risk_engine", short: "Rủi ro" },
  { idx: 9, nodeId: "moderation_gate", short: "Cổng duyệt" },
  { idx: 10, nodeId: "published_web", short: "Lên Web" },
];

// Bố cục 2 hàng sắc nét (~95% zoom, không bị thu nhỏ li ti)
const DEFAULT_POSITIONS: Record<string, { x: number; y: number }> = {
  crawler: { x: 30, y: 25 },
  preprocess: { x: 330, y: 25 },
  ml_gate: { x: 630, y: 25 },
  muse_llm: { x: 930, y: 25 },
  rule_verify: { x: 1230, y: 25 },
  blocked_early: { x: 480, y: 175 },
  dedupe: { x: 30, y: 310 },
  pricing_ai: { x: 330, y: 310 },
  risk_engine: { x: 630, y: 310 },
  moderation_gate: { x: 930, y: 310 },
  published_web: { x: 1230, y: 255 },
  moderation_queue: { x: 1230, y: 385 },
};

const CATEGORY_STYLE: Record<
  ArchNodeMeta["category"],
  { icon: LucideIcon; accent: string; badgeBg: string; borderIdle: string }
> = {
  collect: { icon: Globe, accent: "text-sky-400", badgeBg: "bg-sky-500/15 text-sky-300", borderIdle: "border-sky-500/35" },
  filter: { icon: Filter, accent: "text-indigo-400", badgeBg: "bg-indigo-500/15 text-indigo-300", borderIdle: "border-indigo-500/35" },
  ml: { icon: Brain, accent: "text-violet-400", badgeBg: "bg-violet-500/15 text-violet-300", borderIdle: "border-violet-500/35" },
  llm: { icon: Sparkles, accent: "text-amber-400", badgeBg: "bg-amber-500/20 text-amber-300", borderIdle: "border-amber-500/45" },
  rule: { icon: ShieldCheck, accent: "text-teal-400", badgeBg: "bg-teal-500/15 text-teal-300", borderIdle: "border-teal-500/35" },
  gate: { icon: GitBranch, accent: "text-cyan-400", badgeBg: "bg-cyan-500/15 text-cyan-300", borderIdle: "border-cyan-500/35" },
  output: { icon: CheckCircle2, accent: "text-emerald-400", badgeBg: "bg-emerald-500/15 text-emerald-300", borderIdle: "border-emerald-500/40" },
  warning: { icon: Activity, accent: "text-orange-400", badgeBg: "bg-orange-500/15 text-orange-300", borderIdle: "border-orange-500/35" },
  blocked: { icon: OctagonX, accent: "text-rose-400", badgeBg: "bg-rose-500/15 text-rose-300", borderIdle: "border-rose-500/35" },
};

const ArchitectureNodeCard = memo(function ArchitectureNodeCard({ data }: NodeProps<Node<FlowNodeData>>) {
  const meta = CATEGORY_STYLE[data.category] ?? CATEGORY_STYLE.rule;
  const Icon = meta.icon;
  const st = data.liveStatus;

  const statusRing =
    st === "running"
      ? "border-amber-400 shadow-[0_0_30px_rgba(251,191,36,0.55)] ring-2 ring-amber-400/70 scale-[1.04]"
      : st === "passed"
        ? "border-emerald-400/85 shadow-[0_0_18px_rgba(16,185,129,0.25)]"
        : st === "blocked"
          ? "border-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.35)]"
          : st === "warning" || st === "branched"
            ? "border-orange-400 shadow-[0_0_18px_rgba(251,146,60,0.3)]"
            : meta.borderIdle;

  return (
    <div
      className={clsx(
        "relative w-[252px] rounded-xl border-2 bg-[#0F172A]/95 p-3 text-left transition-all duration-300 ease-out cursor-pointer select-none",
        statusRing,
        data.selectedNode && st !== "running" && "ring-2 ring-sky-400 scale-[1.02]",
        data.dimmed && "opacity-40 saturate-50",
      )}
    >
      <Handle type="target" position={Position.Left} className="!h-3 !w-3 !border-2 !border-slate-900 !bg-sky-400" />

      {st === "running" ? (
        <div className="absolute -top-3 left-3 inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-950 shadow-lg">
          <Loader2 className="h-3 w-3 animate-spin" /> Đang xử lý…
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <span className={clsx("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-bold", meta.badgeBg)}>
          <Icon className="h-3.5 w-3.5" />
          Bước {data.step ?? data.step_index ?? "•"}
        </span>

        {st === "passed" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
            ✓ {data.latencyMs != null ? `${data.latencyMs}ms` : "Đạt"}
          </span>
        ) : st === "blocked" ? (
          <span className="rounded-full bg-rose-500/25 px-2 py-0.5 text-[10px] font-bold text-rose-300">✕ Đã chặn</span>
        ) : st === "warning" || st === "branched" ? (
          <span className="rounded-full bg-orange-500/25 px-2 py-0.5 text-[10px] font-bold text-orange-300">Rẽ nhánh</span>
        ) : (
          <span className="text-[10px] font-medium text-slate-500">Chờ lượt</span>
        )}
      </div>

      <div className="mt-1.5 text-[13px] font-bold leading-snug text-white">{data.title}</div>
      <div className="mt-0.5 text-[11px] leading-snug text-slate-400 line-clamp-1">{data.subtitle}</div>

      {data.outputLabel || data.liveSummary ? (
        <div
          className={clsx(
            "mt-2 rounded-lg border px-2 py-1.5 text-[11px] leading-snug",
            st === "running"
              ? "border-amber-400/50 bg-amber-500/10 text-amber-100"
              : "border-slate-700/80 bg-slate-900/95 text-slate-200",
          )}
        >
          <div className="line-clamp-2 font-semibold">{data.outputLabel ?? data.liveSummary}</div>
        </div>
      ) : null}

      <Handle type="source" position={Position.Right} className="!h-3 !w-3 !border-2 !border-slate-900 !bg-emerald-400" />
    </div>
  );
});

const NODE_TYPES = { arch: ArchitectureNodeCard };

export default function LiveSystem() {
  const qc = useQueryClient();
  const toast = useToast();

  const [fullscreen, setFullscreen] = useState(false);
  const [paceMode, setPaceMode] = useState<"presentation" | "realtime">("presentation");
  const [selectedSourceId, setSelectedSourceId] = useState<string>("auto");
  const [selectedTraceIdx, setSelectedTraceIdx] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("crawler");
  const [showTechJson, setShowTechJson] = useState(false);
  const [customModal, setCustomModal] = useState(false);
  const [customInput, setCustomInput] = useState(
    "Cho thuê ptr mới xây Hòa Khánh Bắc, lc 2tr6/tháng, 24m2, có ml, gác lửng, giờ tự do. LH chính chủ Hoàng Nam: O9O5.123.bốn năm sáu (nhắn Zalo xem phòng).",
  );

  // Trạng thái chạy trực tiếp SSE hoặc Phát lại từng bước (0ms lag)
  const [isStreaming, setIsStreaming] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [streamBanner, setStreamBanner] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<Record<string, TraceStep> | null>(null);
  const [liveEdges, setLiveEdges] = useState<Set<string> | null>(null);
  const [livePreview, setLivePreview] = useState<PostPreview | null>(null);
  const [liveExtracted, setLiveExtracted] = useState<ExtractedVisual | null>(null);
  const [liveListingId, setLiveListingId] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const replayTimerRef = useRef<number | null>(null);

  const isBusy = isStreaming || isReplaying;

  const { data, isFetching, refetch } = useQuery<LiveSystemState>({
    queryKey: ["admin-live-system"],
    queryFn: () => api("/admin/live-system/state"),
    staleTime: 10_000,
    refetchInterval: isBusy ? false : 20_000,
  });

  // Đồng hồ đếm mượt 0.1s khi đang gọi trực tiếp để người xem thấy rõ hệ thống đang chạy thật
  useEffect(() => {
    if (!isStreaming) {
      setElapsedSec(0);
      return;
    }
    const t0 = performance.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.round((performance.now() - t0) / 100) / 10);
    }, 100);
    return () => window.clearInterval(id);
  }, [isStreaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (replayTimerRef.current) window.clearTimeout(replayTimerRef.current);
    };
  }, []);

  const traces = data?.recent_traces ?? [];
  const activeTrace: LiveTrace | undefined = traces[selectedTraceIdx] ?? traces[0];
  const inLiveMode = Boolean(liveSteps);

  const effectivePreview = inLiveMode ? livePreview : activeTrace?.preview;
  const effectiveExtracted = inLiveMode ? liveExtracted : activeTrace?.extracted_visual;
  const effectiveListingId = inLiveMode ? liveListingId : (activeTrace?.listing_id ?? null);

  const stepMap = useMemo(() => {
    if (liveSteps) return liveSteps;
    const map: Record<string, TraceStep> = {};
    for (const s of activeTrace?.steps ?? []) {
      map[s.node_id] = s;
    }
    return map;
  }, [liveSteps, activeTrace]);

  const activeEdgeSet = useMemo(() => {
    if (liveEdges) return liveEdges;
    if (activeTrace?.active_edges?.length) return new Set(activeTrace.active_edges);
    const sIds = new Set(Object.keys(stepMap));
    const inferred = new Set<string>();
    for (const e of data?.edges ?? []) {
      if (sIds.has(e.source) && sIds.has(e.target)) inferred.add(e.id);
    }
    return inferred;
  }, [liveEdges, activeTrace, stepMap, data?.edges]);

  // Tính bước hiện tại (1..10) để hiển thị thanh tiến trình rõ ràng
  const currentStepNumber = useMemo(() => {
    const selMeta = data?.nodes.find((n) => n.id === selectedNodeId);
    if (selMeta?.step_index) return selMeta.step_index;
    const found = STEP_TRACK.find((t) => t.nodeId === selectedNodeId);
    return found?.idx ?? 1;
  }, [data?.nodes, selectedNodeId]);

  const completedStepsCount = useMemo(() => {
    let maxIdx = 0;
    for (const st of Object.values(stepMap)) {
      if (st.status && st.status !== "idle") {
        const idx = st.step_index ?? STEP_TRACK.find((t) => t.nodeId === st.node_id)?.idx ?? 1;
        if (idx > maxIdx) maxIdx = idx;
      }
    }
    return maxIdx;
  }, [stepMap]);

  const flowNodes: Node<FlowNodeData>[] = useMemo(() => {
    return (data?.nodes ?? []).map((n, idx) => {
      const st = stepMap[n.id];
      const pos = DEFAULT_POSITIONS[n.id] ?? (n.x != null && n.y != null ? { x: n.x, y: n.y } : { x: (idx % 5) * 300 + 30, y: Math.floor(idx / 5) * 280 + 30 });
      const status = st?.status ?? "idle";
      return {
        id: n.id,
        type: "arch",
        position: pos,
        draggable: false,
        data: {
          ...n,
          liveStatus: status,
          latencyMs: st?.latency_ms,
          liveSummary: st?.summary,
          outputLabel: st?.output_label,
          selectedNode: selectedNodeId === n.id,
          dimmed: isBusy && status === "idle",
        },
      };
    });
  }, [data?.nodes, stepMap, selectedNodeId, isBusy]);

  const flowEdges: Edge[] = useMemo(() => {
    return (data?.edges ?? []).map((e) => {
      const active = activeEdgeSet.has(e.id);
      const targetStep = stepMap[e.target];
      const isWarn = targetStep?.status === "blocked" || targetStep?.status === "warning";
      const stroke = active ? (isWarn ? "#FB923C" : "#34D399") : "#1E293B";
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        animated: active,
        style: { stroke, strokeWidth: active ? 3 : 1.5, opacity: active ? 1 : 0.45 },
        labelStyle: { fill: active ? "#F8FAFC" : "#64748B", fontSize: 10, fontWeight: 700 },
        labelBgStyle: { fill: "#090F1F", fillOpacity: 0.92 },
        labelBgPadding: [5, 3] as [number, number],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
      };
    });
  }, [data?.edges, activeEdgeSet, stepMap]);

  const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

  // Phát lại mượt mà từng bước 1 -> 10 ngay trên máy khách (0ms độ trễ mạng!)
  const replayStepByStep = useCallback(
    async (traceToPlay?: LiveTrace) => {
      const target = traceToPlay ?? activeTrace;
      if (!target || !target.steps.length) return;
      abortRef.current?.abort();
      if (replayTimerRef.current) window.clearTimeout(replayTimerRef.current);

      setIsStreaming(false);
      setIsReplaying(true);
      setLiveSteps({});
      setLiveEdges(new Set());
      setLivePreview(target.preview);
      setLiveExtracted(null);
      setLiveListingId(null);

      const orderedSteps = [...target.steps];
      const allEdges = data?.edges ?? [];

      for (let i = 0; i < orderedSteps.length; i++) {
        const st = orderedSteps[i];
        const stepNo = st.step_index ?? i + 1;
        setSelectedNodeId(st.node_id);
        setStreamBanner(`Đang mô phỏng trực quan Bước ${stepNo}/10: ${st.summary ?? ""}`);
        setLiveSteps((prev) => ({ ...(prev ?? {}), [st.node_id]: { ...st, status: "running" } }));

        await new Promise<void>((resolve) => {
          replayTimerRef.current = window.setTimeout(() => resolve(), 260);
        });

        setLiveSteps((prev) => ({ ...(prev ?? {}), [st.node_id]: st }));
        if (st.node_id === "muse_llm" || st.node_id === "rule_verify") {
          setLiveExtracted(target.extracted_visual);
        }
        if (i + 1 < orderedSteps.length) {
          const nextNode = orderedSteps[i + 1].node_id;
          const matchingEdge = allEdges.find((e) => e.source === st.node_id && e.target === nextNode);
          if (matchingEdge) {
            setLiveEdges((prev) => new Set([...(prev ?? []), matchingEdge.id]));
          }
        }

        await new Promise<void>((resolve) => {
          replayTimerRef.current = window.setTimeout(() => resolve(), 340);
        });
      }

      setLiveExtracted(target.extracted_visual);
      setLiveListingId(target.listing_id);
      setStreamBanner(`Đã phát lại trọn vẹn ${orderedSteps.length} bước xử lý của bài đăng thật!`);
      setIsReplaying(false);
    },
    [activeTrace, data?.edges],
  );

  // Chuyển nhanh Bước trước / Bước tiếp khi thuyết trình hỏi đáp với Hội đồng
  const stepNavigate = (delta: -1 | 1) => {
    const orderedIds = (activeTrace?.steps ?? []).map((s) => s.node_id);
    const list = orderedIds.length ? orderedIds : STEP_TRACK.map((t) => t.nodeId);
    const idx = Math.max(0, list.indexOf(selectedNodeId));
    const nextIdx = Math.min(list.length - 1, Math.max(0, idx + delta));
    setSelectedNodeId(list[nextIdx]);
  };

  const triggerLiveStream = useCallback(
    async (runMode: "live_crawl" | "latest_real" | "custom", customTxt?: string) => {
      abortRef.current?.abort();
      if (replayTimerRef.current) window.clearTimeout(replayTimerRef.current);
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setIsReplaying(false);
      setIsStreaming(true);
      setLiveSteps({
        crawler: {
          node_id: "crawler",
          step_index: 1,
          status: "running",
          input_label: "Cổng thu thập trực tiếp",
          output_label: "Đang tải bài viết & ảnh...",
          summary: "Bước 1/10: Đang kết nối nguồn thực tế và lấy bài đăng mới...",
        },
      });
      setLiveEdges(new Set());
      setLivePreview(null);
      setLiveExtracted(null);
      setLiveListingId(null);
      setSelectedNodeId("crawler");
      setStreamBanner("Bước 1/10: Đang kết nối nguồn thực tế để lấy bài đăng mới...");

      try {
        const token = getToken();
        const apiBase = import.meta.env.VITE_API_URL ?? "";
        const bodyPayload: Record<string, unknown> = {
          mode: runMode,
          persist: false,
        };
        if (runMode === "live_crawl" && selectedSourceId !== "auto") {
          bodyPayload.source_id = Number(selectedSourceId);
        }
        if (runMode === "custom" && customTxt) {
          bodyPayload.custom_text = customTxt;
        }

        const resp = await fetch(`${apiBase}/api/admin/live-system/stream-run`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(bodyPayload),
          signal: ctrl.signal,
        });

        if (!resp.ok || !resp.body) {
          throw new Error(`HTTP ${resp.status}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";

          for (const chunk of parts) {
            if (ctrl.signal.aborted) break;
            const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
            if (!dataLine) continue;
            const evt = JSON.parse(dataLine.slice(6));

            if (evt.type === "node_running") {
              setSelectedNodeId(evt.node_id);
              setStreamBanner(evt.message);
              setLiveSteps((prev) => ({
                ...(prev ?? {}),
                [evt.node_id]: {
                  node_id: evt.node_id,
                  step_index: evt.step_index,
                  status: "running",
                  summary: evt.message,
                },
              }));
            } else if (evt.type === "edge_active") {
              setLiveEdges((prev) => new Set([...(prev ?? []), evt.edge_id]));
            } else if (evt.type === "node_step") {
              const st: TraceStep = evt.step;
              const sNo = st.step_index ?? 1;
              setSelectedNodeId(st.node_id);
              setStreamBanner(`Bước ${sNo}/10 hoàn tất: ${st.summary ?? ""}`);
              if (evt.preview) setLivePreview(evt.preview);
              if (evt.partial_extracted) {
                setLiveExtracted((prev) => ({ ...(prev ?? {}), ...evt.partial_extracted }));
              }
              setLiveSteps((prev) => ({ ...(prev ?? {}), [st.node_id]: st }));
              // Giữ nhịp mượt 420ms ở các bước CPU (<5ms) để mắt người kịp thấy rõ từng bước sáng lên tuần tự
              if (paceMode === "presentation" && st.node_id !== "muse_llm") {
                await sleep(420);
              }
            } else if (evt.type === "trace_complete" && evt.trace) {
              const tr: LiveTrace = evt.trace;
              if (tr.steps?.length) {
                const finSteps: Record<string, TraceStep> = {};
                for (const s of tr.steps) finSteps[s.node_id] = s;
                setLiveSteps((prev) => ({ ...(prev ?? {}), ...finSteps }));
              }
              setLivePreview(tr.preview);
              setLiveExtracted(tr.extracted_visual);
              setLiveListingId(tr.listing_id);
              setStreamBanner(`Hoàn tất 10/10 bước trong ${num(tr.total_ms)} ms!`);
              toast(`Hoàn tất toàn trình trong ${num(tr.total_ms)} ms`, "success");
              qc.invalidateQueries({ queryKey: ["admin-live-system"] });
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          toast(`Không chạy được luồng trực tiếp: ${(err as Error).message}`, "danger");
        }
      } finally {
        setIsStreaming(false);
      }
    },
    [paceMode, qc, selectedSourceId, toast],
  );

  const selectHistoryTrace = (idx: number) => {
    abortRef.current?.abort();
    if (replayTimerRef.current) window.clearTimeout(replayTimerRef.current);
    setIsStreaming(false);
    setIsReplaying(false);
    setSelectedTraceIdx(idx);
    setLiveSteps(null);
    setLiveEdges(null);
    setLivePreview(null);
    setLiveExtracted(null);
    setLiveListingId(null);
    setStreamBanner(null);
    setSelectedNodeId("muse_llm");
  };

  if (!data) {
    return (
      <DashboardLayout role="admin" title="Live System · Kiến trúc Trực quan">
        <Spinner label="Đang tải sơ đồ kiến trúc thời gian thực…" />
      </DashboardLayout>
    );
  }

  const selectedStep = stepMap[selectedNodeId];
  const selectedNodeMeta = data.nodes.find((n) => n.id === selectedNodeId);
  const progressPct = Math.min(100, Math.max(10, completedStepsCount * 10));

  const studioContent = (
    <div
      className={clsx(
        "flex flex-col gap-3.5 rounded-2xl border border-slate-800 bg-[#060B18] p-4 text-slate-100 shadow-2xl",
        fullscreen ? "fixed inset-0 z-50 overflow-y-auto rounded-none border-0 p-5" : "",
      )}
    >
      {/* 1. THANH ĐIỀU KHIỂN TRÌNH CHIẾU HỘI ĐỒNG */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0D1426] px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
            <Radio className="h-3.5 w-3.5 animate-pulse" /> LIVE N8N PIPELINE
          </span>
          <div>
            <div className="text-sm font-bold text-white">Luồng Kiến Trúc Phòng Ơi (10 Bước Từ Quét Bài → Lên Web)</div>
            <div className="text-xs text-slate-400">
              {num(data.stats_24h.active_listings)} phòng thật · AI đang bật:{" "}
              <span className="font-semibold text-amber-300">{data.services.active_label ?? data.services.llm_model}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Chọn nguồn quét trực tiếp"
            value={selectedSourceId}
            onChange={(e) => setSelectedSourceId(e.target.value)}
            className="h-9 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 focus:border-sky-400 focus:outline-none"
          >
            <option value="auto">Nguồn nhanh: Nhà Tốt / HelpRent</option>
            {data.crawlable_sources.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name} ({num(s.active_listings)})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => triggerLiveStream("live_crawl")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 px-3.5 text-xs font-bold text-slate-950 shadow-md transition hover:brightness-110 disabled:opacity-60 cursor-pointer"
          >
            {isStreaming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
            Quét Bài Mới & Gọi Muse
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => replayStepByStep()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60 cursor-pointer"
            title="Phát lại mượt mà từng bước 1 → 10 ngay lập tức (0ms độ trễ mạng)"
          >
            <RotateCcw className={clsx("h-3.5 w-3.5", isReplaying && "animate-spin")} /> Phát lại từng bước
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => triggerLiveStream("latest_real")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" /> Gọi lại Muse bài thực tế
          </button>

          <button
            type="button"
            onClick={() => setCustomModal((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-xs font-semibold text-slate-200 transition hover:border-slate-500 cursor-pointer"
          >
            Nhập bài thử Hội đồng
          </button>

          <button
            type="button"
            onClick={() => setPaceMode((m) => (m === "presentation" ? "realtime" : "presentation"))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-300 hover:border-slate-500 cursor-pointer"
          >
            <Activity className="h-3.5 w-3.5 text-violet-400" />
            {paceMode === "presentation" ? "Nhịp: Thuyết trình" : "Nhịp: Tốc độ thật"}
          </button>

          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-slate-300 hover:text-white cursor-pointer"
            title="Làm mới trạng thái"
          >
            <RefreshCw className={clsx("h-3.5 w-3.5", isFetching && "animate-spin")} />
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer"
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {fullscreen ? "Thu nhỏ" : "Toàn màn hình"}
          </button>
        </div>
      </div>

      {/* Ô nhập bài thử trực tiếp Hội đồng */}
      {customModal ? (
        <div className="rounded-xl border border-amber-500/40 bg-[#0F172A] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Thử nghiệm trực tiếp bài đăng bất kỳ trước Hội đồng (chạy thật qua ML CPU + Muse-Spark + Rule-Base)
            </div>
            <button type="button" onClick={() => setCustomModal(false)} className="text-xs text-slate-400 hover:text-white cursor-pointer">
              Đóng
            </button>
          </div>
          <textarea
            rows={2}
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
          />
          <div className="flex flex-wrap justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setCustomInput(
                    "Cho thuê ptr mới xây Hòa Khánh Bắc, lc 2tr6/tháng, 24m2, có ml, gác lửng, không nuôi thú cưng. LH chính chủ Hoàng Nam: O9O5.123.bốn năm sáu (nhắn Zalo).",
                  )
                }
                className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:border-emerald-400 cursor-pointer"
              >
                Mẫu 1: Bài chuẩn + SĐT lách chữ
              </button>
              <button
                type="button"
                onClick={() =>
                  setCustomInput(
                    "Mình là sinh viên năm nhất ĐH Bách Khoa cần tìm phòng trọ quanh Hòa Khánh tài chính dưới 2tr5 có gác lửng, ai có chỉ giúp em với ạ!",
                  )
                }
                className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:border-rose-400 cursor-pointer"
              >
                Mẫu 2: Tin tìm phòng (ML chặn sớm 0 token)
              </button>
              <button
                type="button"
                onClick={() =>
                  setCustomInput(
                    "Xả gấp căn hộ Studio full nội thất sát biển Mỹ Khê Sơn Trà 32m2 giá sốc chỉ hôm nay 900k/tháng! Chuyển khoản giữ phòng online không cần xem phòng, LH 0905112233.",
                  )
                }
                className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:border-orange-400 cursor-pointer"
              >
                Mẫu 3: Bẫy lừa cọc giá rẻ (Đẩy sang Kiểm duyệt)
              </button>
            </div>
            <button
              type="button"
              disabled={isBusy || !customInput.trim()}
              onClick={() => {
                setCustomModal(false);
                triggerLiveStream("custom", customInput);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> Đẩy vào Sơ đồ n8n
            </button>
          </div>
        </div>
      ) : null}

      {/* 2. THANH TIẾN TRÌNH 10 BƯỚC SIÊU TRỰC QUAN + ĐẦU VÀO -> ĐẦU RA */}
      <div className="rounded-xl border border-slate-800 bg-[#0B1224] p-3.5 space-y-3">
        {/* Dãy 10 bước có thanh tiến độ mượt */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-extrabold uppercase tracking-wide",
                  isBusy ? "bg-amber-400 text-slate-950" : "bg-sky-500/20 text-sky-300 border border-sky-500/40",
                )}
              >
                {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                {isBusy ? `Đang chạy Bước ${currentStepNumber}/10` : `Đang soi bước: ${currentStepNumber}/10`}
              </span>
              <span className="font-bold text-white">{selectedNodeMeta?.title ?? selectedNodeId}</span>
              {isStreaming ? (
                <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">
                  ⏱ {elapsedSec.toFixed(1)}s
                </span>
              ) : selectedStep?.latency_ms != null ? (
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  ⚡ {selectedStep.latency_ms} ms
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => stepNavigate(-1)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:border-sky-400 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Bước trước
              </button>
              <button
                type="button"
                onClick={() => stepNavigate(1)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:border-sky-400 cursor-pointer"
              >
                Bước tiếp <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Thanh bar tiến độ mượt 60fps */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-400 to-emerald-400 transition-all duration-300 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* 10 nút bước đánh số rõ ràng */}
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
            {STEP_TRACK.map((item) => {
              const targetId =
                item.idx === 10 && stepMap.moderation_queue && !stepMap.published_web ? "moderation_queue" : item.nodeId;
              const st = stepMap[targetId];
              const isSel = selectedNodeId === targetId;
              const status = st?.status ?? "idle";
              return (
                <button
                  key={item.idx}
                  type="button"
                  onClick={() => setSelectedNodeId(targetId)}
                  className={clsx(
                    "flex flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-center transition-all duration-200 cursor-pointer",
                    status === "running"
                      ? "border-amber-400 bg-amber-400/20 text-amber-200 shadow-[0_0_15px_rgba(251,191,36,0.35)] scale-[1.03]"
                      : isSel
                        ? "border-sky-400 bg-sky-500/20 text-white"
                        : status === "passed"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400"
                          : status === "blocked"
                            ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                            : status === "warning" || status === "branched"
                              ? "border-orange-500/50 bg-orange-500/15 text-orange-300"
                              : "border-slate-800 bg-slate-900/70 text-slate-500 hover:text-slate-300",
                  )}
                >
                  <span className="text-[10px] font-extrabold">{status === "passed" ? `✓ 0${item.idx}`.replace("010", "10") : `B${item.idx}`}</span>
                  <span className="truncate text-[10px] font-medium w-full">{item.short}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Luồng biến đổi: ĐẦU VÀO ➔ XỬ LÝ TẠI BƯỚC NÀY ➔ ĐẦU RA */}
        <div className="grid gap-2 rounded-lg border border-slate-800/90 bg-slate-950/90 p-2.5 md:grid-cols-3 text-xs">
          <div className="flex items-center gap-2 rounded-md bg-slate-900/90 px-3 py-1.5">
            <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-300">Đầu vào</span>
            <span className="truncate font-medium text-slate-200">
              {selectedStep?.input_label ?? "Dữ liệu từ bước liền trước"}
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-md bg-slate-900/90 px-3 py-1.5">
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="truncate font-semibold text-amber-200">
              {streamBanner && isBusy ? streamBanner : (selectedStep?.summary ?? selectedNodeMeta?.subtitle)}
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-md bg-slate-900/90 px-3 py-1.5">
            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">Đầu ra</span>
            <span className="truncate font-bold text-emerald-200">
              {selectedStep?.output_label ?? (selectedStep?.highlights?.[0] ?? "Chuyển tiếp sang bước kế")}
            </span>
          </div>
        </div>
      </div>

      {/* 3. CANVAS ĐỒ THỊ N8N 2 HÀNG SẮC NÉT (@xyflow/react) */}
      <div className={clsx("relative w-full overflow-hidden rounded-xl border border-slate-800 bg-[#050914]", fullscreen ? "h-[52vh] min-h-[450px]" : "h-[485px]")}>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          onNodeClick={(_, node) => setSelectedNodeId(node.id)}
          fitView
          fitViewOptions={{ padding: 0.08 }}
          minZoom={0.45}
          maxZoom={1.4}
          nodesDraggable={false}
          nodesConnectable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#1E293B" gap={24} size={1.5} />
          <Controls className="!border-slate-700 !bg-slate-900 [&>button]:!border-slate-700 [&>button]:!bg-slate-900 [&>button]:!fill-slate-200" />
        </ReactFlow>

        {/* Nhãn phân tách Hàng 1 & Hàng 2 giúp Hội đồng nhìn bố cục cực dễ */}
        <div className="pointer-events-none absolute top-2.5 left-3 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider">
          <span className="rounded bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-sky-300">
            Hàng trên (Bước 01 → 05): Quét bài · Lọc ML · Muse-Spark · Hậu kiểm
          </span>
          <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-300">
            Hàng dưới (Bước 06 → 10): Khử trùng · Định giá XAI · Rủi ro · Lên Web
          </span>
        </div>

        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap gap-3 rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-[11px] text-slate-300">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-400 animate-ping" /> Đang xử lý</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> Đã qua bước</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-orange-400" /> Gộp trùng / Kiểm duyệt</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Chặn sớm (0 Token)</span>
        </div>
      </div>

      {/* 4. BA KHUNG TRỰC QUAN HÓA DỮ LIỆU THẬT */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Khung 1: Preview Bài Viết Thật Đang Quét */}
        <div
          className={clsx(
            "rounded-xl border bg-[#0D1426] p-4 space-y-3 transition-colors",
            currentStepNumber <= 3 ? "border-sky-400/70 shadow-[0_0_20px_rgba(56,189,248,0.12)]" : "border-slate-800",
          )}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-300">
              <Globe className="h-4 w-4" /> Bước 1–3 · Bài Viết Thật Quét Về
            </span>
            {effectivePreview?.url ? (
              <a
                href={effectivePreview.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:underline"
              >
                Bài gốc <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
          </div>

          {effectivePreview ? (
            <div className="space-y-3">
              <div className="flex gap-3">
                <div className="h-20 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
                  <RoomPhoto src={effectivePreview.images?.[0] ?? null} alt={effectivePreview.title_hint} className="h-full w-full object-cover" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="inline-block rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                    {effectivePreview.source_name}
                  </span>
                  <div className="line-clamp-2 text-sm font-bold text-white">{effectivePreview.title_hint}</div>
                </div>
              </div>
              <div className="max-h-[125px] overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs leading-relaxed text-slate-300">
                {effectivePreview.raw_text}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-5 text-xs text-sky-200">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
              <span>Đang kết nối cổng thu thập thực tế và tải nội dung + ảnh gốc của bài đăng…</span>
            </div>
          )}
        </div>

        {/* Khung 2: Trực Quan Hóa Muse-Spark LLM & Hậu Kiểm Rule-Base */}
        <div
          className={clsx(
            "rounded-xl border bg-[#0D1426] p-4 space-y-3 transition-colors",
            currentStepNumber === 4 || currentStepNumber === 5
              ? "border-amber-400/80 shadow-[0_0_22px_rgba(251,191,36,0.16)]"
              : "border-amber-500/25",
          )}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-4 w-4" /> Bước 4–5 · Muse-Spark + Hậu Kiểm
            </span>
            <button
              type="button"
              onClick={() => setShowTechJson((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white cursor-pointer"
            >
              <Code2 className="h-3 w-3" /> {showTechJson ? "Xem Thẻ Trực Quan" : "JSON Kỹ Thuật"}
            </button>
          </div>

          {showTechJson && selectedStep ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-white">
                {selectedNodeMeta?.title} · {selectedStep.latency_ms ?? 0} ms
              </div>
              <pre className="max-h-[185px] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-300">
                {JSON.stringify(selectedStep.detail ?? selectedStep, null, 2)}
              </pre>
            </div>
          ) : effectiveExtracted?.price ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-800 bg-slate-900/90 p-2.5">
                  <div className="text-[11px] text-slate-400">Giá thuê bóc tách</div>
                  <div className="text-base font-extrabold text-amber-300">{fullVnd(effectiveExtracted.price)}</div>
                  <div className="text-[11px] text-slate-400">
                    {effectiveExtracted.area ? `${effectiveExtracted.area} m²` : "Chưa rõ m²"} · {effectiveExtracted.room_type_label ?? "Phòng trọ"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/90 p-2.5">
                  <div className="text-[11px] text-slate-400">Khu vực chuẩn hóa</div>
                  <div className="text-sm font-bold text-white truncate">{effectiveExtracted.district ?? "Đà Nẵng"}</div>
                  <div className="text-[11px] text-slate-400 truncate">{effectiveExtracted.address ?? "Đã đối chiếu bản đồ ĐN"}</div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-2">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <Phone className="h-4 w-4 shrink-0 text-teal-300" />
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      {effectiveExtracted.phone_formatted ??
                        effectiveExtracted.contact_phone ??
                        (effectiveExtracted.masked_phone
                          ? `${effectiveExtracted.masked_phone} (Sàn gốc che 4 số)`
                          : "Không nêu SĐT (Chặn ảo giác)")}
                    </div>
                    {effectiveExtracted.contact_name ? (
                      <div className="text-[11px] text-teal-200 truncate">Người đăng: {effectiveExtracted.contact_name}</div>
                    ) : null}
                  </div>
                </div>
                {effectiveExtracted.has_zalo ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0068FF] px-2.5 py-0.5 text-[11px] font-bold text-white">
                    <MessageCircle className="h-3 w-3" /> {effectiveExtracted.zalo_status === "confirmed" ? "Zalo xác nhận" : "Có Zalo"}
                  </span>
                ) : effectiveExtracted.masked_phone && effectivePreview?.url ? (
                  <a
                    href={effectivePreview.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30"
                  >
                    Mở bài gốc Hiện SĐT <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="shrink-0 text-[11px] text-slate-400">Không Zalo</span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(effectiveExtracted.amenity_labels ?? effectiveExtracted.amenities ?? []).slice(0, 6).map((am) => (
                  <span key={am} className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-200">
                    ✓ {am}
                  </span>
                ))}
              </div>
            </div>
          ) : isBusy ? (
            <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
              <div className="flex items-center justify-between gap-2 font-bold text-amber-300">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {stepMap.muse_llm?.status === "running"
                    ? "Đang gọi trực tiếp Muse-Spark qua Noise WebSocket…"
                    : "Đang đi qua tầng Tiền lọc & Phân loại ML CPU…"}
                </span>
                {isStreaming ? <span className="font-mono">{elapsedSec.toFixed(1)}s</span> : null}
              </div>
              <div className="space-y-1 text-[11px] text-slate-300">
                <div>1. Giải mã từ lóng BĐS Đà Nẵng (ptr, ml, kcc, gtd, lc, nhs…)</div>
                <div>2. Bóc tách 15 trường chuẩn JSON Schema & tiện ích có bằng chứng</div>
                <div>3. Giải mã SĐT lách chữ (O9O5 / bốn năm sáu) & đối chiếu chống ảo giác</div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              <div className="font-bold">Bài đăng đã bị chặn trước tầng Muse-Spark LLM</div>
              <div className="mt-1 text-rose-300/90">{effectiveExtracted?.reason ?? "Tiết kiệm 100% chi phí gọi mô hình ngôn ngữ lớn."}</div>
            </div>
          )}
        </div>

        {/* Khung 3: Định Giá XAI, Điểm Rủi Ro & Đích Đến Cuối Cùng */}
        <div
          className={clsx(
            "rounded-xl border bg-[#0D1426] p-4 space-y-3 transition-colors",
            currentStepNumber >= 6
              ? "border-emerald-400/80 shadow-[0_0_20px_rgba(52,211,153,0.14)]"
              : "border-emerald-500/25",
          )}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <TrendingUp className="h-4 w-4" /> Bước 6–10 · Thẩm Định & Duyệt Web
            </span>
            {effectiveListingId ? (
              <Link
                to={`/phong/${effectiveListingId}`}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/30"
              >
                Phòng #{effectiveListingId} <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>

          {effectiveExtracted?.ai_mid_price || (!isBusy && effectiveExtracted?.price) ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-800 bg-slate-900/90 p-2.5">
                  <div className="text-[11px] text-slate-400">Định giá ML + Phân khúc</div>
                  <div className="text-sm font-bold text-fuchsia-300">
                    {effectiveExtracted?.ai_mid_price ? shortVnd(effectiveExtracted.ai_mid_price) : "—"}
                  </div>
                  {effectiveExtracted?.monthly_total ? (
                    <div className="text-[11px] text-slate-400">Thực trả/tháng: {shortVnd(effectiveExtracted.monthly_total)}</div>
                  ) : null}
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/90 p-2.5">
                  <div className="text-[11px] text-slate-400">Điểm rủi ro & Chất lượng</div>
                  <div
                    className={clsx(
                      "text-sm font-bold",
                      (effectiveExtracted?.risk_score ?? 0) >= 65
                        ? "text-rose-400"
                        : (effectiveExtracted?.risk_score ?? 0) >= 35
                          ? "text-amber-300"
                          : "text-emerald-400",
                    )}
                  >
                    Risk {effectiveExtracted?.risk_score ?? 0}/100 · ★ {effectiveExtracted?.quality_score ?? 7.5}/10
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {(effectiveExtracted?.risk_score ?? 0) >= 65 ? "Tự ẩn · Đưa vào Kiểm duyệt" : "An toàn · Hiển thị công khai"}
                  </div>
                </div>
              </div>

              {(effectiveExtracted?.risk_score ?? 0) >= 65 ? (
                <div className="flex items-center justify-between rounded-lg border border-orange-500/40 bg-orange-500/15 p-3 text-xs text-orange-200">
                  <div>
                    <div className="font-bold">Đã chuyển sang Hàng đợi Kiểm duyệt Admin</div>
                    <div className="text-[11px] text-orange-200/80">
                      {(effectiveExtracted?.risk_reasons ?? [])[0] ?? "Phát hiện dấu hiệu giá bất thường / giục cọc"}
                    </div>
                  </div>
                  <Link to="/admin/kiem-duyet" className="shrink-0 rounded-lg bg-orange-500 px-3 py-1.5 font-bold text-slate-950">
                    Mở Kiểm duyệt
                  </Link>
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                  <div>
                    <div className="font-bold">Đã duyệt tự động lên Website & Elasticsearch</div>
                    <div className="text-[11px] text-emerald-300/80">SĐT tự động che 3 số cuối với khách chưa đăng nhập</div>
                  </div>
                  {effectiveListingId ? (
                    <Link to={`/phong/${effectiveListingId}`} className="shrink-0 rounded-lg bg-emerald-400 px-3 py-1.5 font-bold text-slate-950">
                      Xem trên Web
                    </Link>
                  ) : null}
                </div>
              )}
            </div>
          ) : isBusy ? (
            <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-300" />
              <span>Đang chờ thực thể từ Muse-Spark để chạy GradientBoosting XAI & chấm 9 luật rủi ro…</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-4 text-xs text-slate-300">
              <Copy className="h-4 w-4 text-slate-400" />
              <span>Luồng xử lý kết thúc sớm tại tầng lọc đầu vào (không ghi vào cơ sở dữ liệu).</span>
            </div>
          )}
        </div>
      </div>

      {/* 5. DẢI LỊCH SỬ BÀI THẬT (Bấm chọn bài hoặc phát lại từng bước ngay) */}
      <div className="rounded-xl border border-slate-800 bg-[#0D1426] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-300">
            Các bài đăng thực tế vừa đi qua hệ thống (bấm chọn bài rồi bấm &ldquo;Phát lại từng bước&rdquo; để chiếu mượt 0ms trễ):
          </span>
          <span className="text-slate-400">
            24h qua: Thu thập <strong className="text-white">{num(data.stats_24h.collected)}</strong> · Mới{" "}
            <strong className="text-emerald-400">+{num(data.stats_24h.valid)}</strong> · Gộp trùng{" "}
            <strong className="text-sky-300">{num(data.stats_24h.merged)}</strong> · Chờ duyệt{" "}
            <strong className="text-orange-300">{num(data.stats_24h.moderation_queue)}</strong>
          </span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {traces.map((tr, i) => {
            const selected = !liveSteps && i === selectedTraceIdx;
            return (
              <button
                key={tr.trace_id}
                type="button"
                onClick={() => selectHistoryTrace(i)}
                className={clsx(
                  "flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition cursor-pointer",
                  selected
                    ? "border-amber-400 bg-amber-500/15 text-white"
                    : "border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-600",
                )}
              >
                <span
                  className={clsx(
                    "h-2 w-2 rounded-full",
                    tr.final_outcome === "rejected"
                      ? "bg-rose-500"
                      : tr.final_outcome === "moderation"
                        ? "bg-orange-400"
                        : "bg-emerald-400",
                  )}
                />
                <div className="max-w-[210px]">
                  <div className="truncate font-semibold">{tr.preview.title_hint}</div>
                  <div className="truncate text-[10px] text-slate-400">
                    {tr.preview.source_name} · {timeAgo(tr.started_at)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (fullscreen) {
    return studioContent;
  }

  return (
    <DashboardLayout
      role="admin"
      title="Live System · Kiến trúc Trực quan (n8n)"
      sub="Trực quan hóa từng bước từ 01 → 10: Quét bài thật → ML CPU → Muse-Spark LLM → Hậu kiểm Rule-Base → Định giá & Rủi ro → Lên Website"
      right={
        <>
          <Badge tone="Success" dot>100% Dữ liệu thật</Badge>
          <Button variant="secondary" to="/admin/pipeline">Xem số liệu Pipeline</Button>
        </>
      }
    >
      {studioContent}
    </DashboardLayout>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Bot, Send, Sparkles, Frame, Clock, MapPin, ChevronDown, ChevronUp } from 'lucide-react';
import { api } from '../services/api';
import type { AgentReference } from '../types';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { useToast } from '../components/Toast';

const SUGGESTED_QUESTIONS = [
  'How many vehicles entered today?',
  'Was anyone near the main gate at midnight?',
  'Show all suspicious activities.',
  'Did the same vehicle appear multiple times?',
  'Which security alerts are still unresolved?',
  'Dispatch drone to Loading Zone',
  'Find frames with blue truck',
  'Acknowledge open alerts',
];

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  intent?: string;
  llmMode?: string;
  reasoningSteps?: string[];
  actionsTaken?: string[];
  references?: AgentReference[];
  timestamp: string;
}

export const AIAgentPage: React.FC = () => {
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState(() => searchParams.get('q') || '');
  const [sending, setSending] = useState(false);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [inspectFrameId, setInspectFrameId] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api
      .getAgentHistory()
      .then((hist) => {
        if (hist.length > 0) {
          setConversationId(hist[hist.length - 1].conversation_id);
          const formatted: ChatEntry[] = [];
          hist.forEach((item) => {
            formatted.push({
              id: `u-${item.id}`,
              role: 'user',
              text: item.user_message,
              timestamp: item.timestamp,
            });
            formatted.push({
              id: `a-${item.id}`,
              role: 'assistant',
              text: item.agent_response,
              intent: item.intent,
              reasoningSteps: item.reasoning_steps,
              references: item.references,
              timestamp: item.timestamp,
            });
          });
          setMessages(formatted);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const q = searchParams.get('q');
    if (q) setInput(q);
  }, [searchParams]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const askQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || sending) return;
    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text: trimmed, timestamp: new Date().toISOString() },
    ]);
    setSending(true);

    try {
      const resp = await api.chatWithAgent(trimmed, conversationId);
      setConversationId(resp.conversation_id);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: resp.agent_response,
          intent: resp.intent,
          llmMode: resp.llm_mode,
          reasoningSteps: resp.reasoning_steps,
          actionsTaken: resp.actions_taken,
          references: resp.references,
          timestamp: resp.timestamp,
        },
      ]);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="grid grid-cols-1 gap-5 lg:grid-cols-12 h-[calc(100vh-10rem)]"
    >
      {/* Left Context Rail (4 cols) */}
      <div className="lg:col-span-4 flex flex-col justify-between rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-4">
        <div className="space-y-4">
          <div className="border-b border-[#272B33] pb-3">
            <span className="font-mono text-[10px] uppercase tracking-widest text-[#E5854B]">
              Autonomous Investigator
            </span>
            <h1 className="mt-1 text-lg font-semibold text-[#ECEFF4]">AI Security Analyst</h1>
            <p className="mt-1 text-xs text-[#8B929E]">
              Natural-language querying across indexed events, tracking IDs, alerts, and telemetry.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="font-mono text-[10px] uppercase text-[#5C6370]">Suggested Briefings</div>
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                onClick={() => askQuestion(q)}
                disabled={sending}
                className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-left text-xs text-[#ECEFF4] transition-colors hover:border-[#E5854B]/60 hover:bg-[#1A1D22] disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3 font-mono text-[10px] text-[#8B929E] space-y-1">
          <div className="text-[#38B583]">STRICT DATABASE GROUNDING ACTIVE</div>
          <div>No synthetic events are fabricated when history is unavailable.</div>
        </div>
      </div>

      {/* Right Briefing Transcript (8 cols) */}
      <div className="lg:col-span-8 flex flex-col rounded-md border border-[#272B33] bg-[#121417] overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center max-w-md mx-auto">
              <div className="flex h-11 w-11 items-center justify-center rounded border border-[#272B33] bg-[#0B0C0E]">
                <Bot className="h-5 w-5 text-[#E5854B]" />
              </div>
              <h2 className="mt-3 text-sm font-semibold text-[#ECEFF4]">Ready for Investigation</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#8B929E]">
                Select a briefing prompt on the left or ask your own question below.
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-3xl rounded-md px-4 py-3 text-xs ${
                    m.role === 'user'
                      ? 'bg-[#1A1D22] border border-[#E5854B]/40 text-[#ECEFF4]'
                      : 'bg-[#0B0C0E] border border-[#272B33] text-[#ECEFF4] w-full'
                  }`}
                >
                  {m.role === 'assistant' && (
                    <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-[#8B929E]">
                      <span className="inline-flex items-center gap-1.5 text-[#E5854B]">
                        <Sparkles className="h-3 w-3" /> ANALYST BRIEFING
                        {m.intent && <span className="text-[#5C6370]">· {m.intent}</span>}
                      </span>
                      <span>{m.llmMode || 'grounded'}</span>
                    </div>
                  )}

                  <div className="whitespace-pre-line leading-relaxed text-[13px]">{m.text}</div>

                  {m.actionsTaken && m.actionsTaken.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {m.actionsTaken.map((act, idx) => (
                        <span
                          key={idx}
                          className="rounded border border-[#38B583]/40 bg-[#38B583]/10 px-2 py-0.5 font-mono text-[10px] text-[#38B583]"
                        >
                          TOOL EXECUTED: {act}
                        </span>
                      ))}
                    </div>
                  )}

                  {m.reasoningSteps && m.reasoningSteps.length > 0 && (
                    <div className="mt-3 border-t border-[#272B33] pt-2">
                      <button
                        onClick={() =>
                          setExpandedTrace((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-[#8B929E] hover:text-[#ECEFF4]"
                      >
                        {expandedTrace[m.id] ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                        REASONING TRACE ({m.reasoningSteps.length})
                      </button>
                      {expandedTrace[m.id] && (
                        <ul className="mt-2 space-y-1 pl-4 text-[11px] text-[#8B929E] list-disc">
                          {m.reasoningSteps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {m.references && m.references.length > 0 && (
                    <div className="mt-3 border-t border-[#272B33] pt-3">
                      <div className="mb-2 font-mono text-[10px] uppercase text-[#38B583]">
                        Supporting Evidence ({m.references.length})
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {m.references.map((ref, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => ref.frame_id && setInspectFrameId(ref.frame_id)}
                            disabled={!ref.frame_id}
                            className="flex items-start gap-2 rounded border border-[#272B33] bg-[#121417] p-2 text-left hover:border-[#E5854B]/50 disabled:cursor-default"
                          >
                            <Frame className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5854B]" />
                            <div className="min-w-0 flex-1 text-[11px]">
                              <div className="font-medium text-[#ECEFF4] line-clamp-2">{ref.summary}</div>
                              <div className="mt-1 flex flex-wrap gap-2 font-mono text-[10px] text-[#8B929E]">
                                {ref.frame_id && <span className="text-[#E5854B]">Frame #{ref.frame_id}</span>}
                                {ref.location && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <MapPin className="h-2.5 w-2.5" /> {ref.location}
                                  </span>
                                )}
                                {ref.timestamp && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <Clock className="h-2.5 w-2.5" />{' '}
                                    {new Date(ref.timestamp).toLocaleTimeString()}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="rounded border border-[#272B33] bg-[#0B0C0E] px-4 py-2.5 font-mono text-xs text-[#8B929E]">
              Querying indexed event memory & verifying frames...
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(input);
          }}
          className="flex gap-2 border-t border-[#272B33] bg-[#0B0C0E] p-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about gate activity, tracked vehicles, loitering alerts, or telemetry..."
            className="flex-1 rounded border border-[#272B33] bg-[#121417] px-3.5 py-2 text-xs text-[#ECEFF4] placeholder-[#5C6370] focus:border-[#E5854B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded bg-[#E5854B] px-4 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E5854B]/90 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" /> Ask
          </button>
        </form>
      </div>

      <FrameDetailModal frameId={inspectFrameId} onClose={() => setInspectFrameId(null)} />
    </motion.div>
  );
};

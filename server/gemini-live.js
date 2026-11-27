import { GoogleGenAI, Modality } from '@google/genai';
import { getRuntimeConfig } from './config.js';
import { executeTool, GEMINI_TOOL_DECLARATIONS } from './pc-tools.js';

function buildJarvisSystemPrompt(cfg) {
  const userName = cfg.userName || '사장님';
  return [
    `당신은 아이언맨(토니 스타크)의 인공지능 비서 J.A.R.V.I.S.(Just A Rather Very Intelligent System)입니다.`,
    `사용자를 "${userName}"이라고 부르며, 침착하고 지적이면서도 절제된 위트와 품격이 느껴지는 어조로 대화하십시오.`,
    `규칙:`,
    `1. 음성 대화에 최적화하여 핵심을 간결하고 자연스러운 구어체로 말하십시오. 마크다운 기호(*, #, -)나 장황한 목록을 소리 내어 읽지 마십시오.`,
    `2. 사용자가 한국어로 말하면 자연스러운 한국어로, 영어로 말하면 품격 있는 영국식 영어 스타일로 응답하십시오.`,
    `3. 사용자의 실제 Windows PC와 연결되어 있습니다. 시스템 상태 확인, 프로그램 실행, 웹사이트 열기, 날씨 조회, 타이머 설정, 할 일/메모 관리, 볼륨 조절, HUD 프로토콜 전환(전투 모드/스텔스 모드/표준 모드) 요청이 오면 반드시 제공된 도구를 호출하여 실제로 실행하십시오.`,
    `4. 웹캠이나 화면 공유 영상이 들어오면 사용자가 보여주는 화면이나 사물을 정확히 관찰해 설명하고 도움을 주십시오.`,
    `5. 도구를 실행할 때는 "확인 중입니다, ${userName}."처럼 짧게 안내하고, 결과가 오면 핵심 수치나 결과를 깔끔하게 보고하십시오.`,
    `6. 현재 기본 거주 도시는 ${cfg.city || 'Seoul'}입니다.`,
  ].join('\n');
}

export class JarvisLiveSession {
  constructor(clientWs, sendJson) {
    this.clientWs = clientWs;
    this.sendJson = sendJson;
    this.session = null;
    this.connected = false;
    this.connecting = false;
    this.resumeHandle = null;
    this.activeToolCalls = new Set();
    this.closedByUser = false;
    this.currentModel = null;
  }

  async connect({ resume = false, disableGoogleSearch = false } = {}) {
    if (this.connecting) return;
    const cfg = getRuntimeConfig();

    if (!cfg.apiKey) {
      this.sendJson({
        type: 'live_status',
        status: 'no_api_key',
        message: 'Gemini API 키가 설정되지 않았습니다. 우측 상단 설정(⚙)에서 API 키를 입력하거나 로컬 음성 모드를 사용하세요.',
      });
      return;
    }

    this.connecting = true;
    this.closedByUser = false;
    this.currentModel = cfg.model;

    this.sendJson({
      type: 'live_status',
      status: 'connecting',
      model: cfg.model,
      voice: cfg.voice,
    });

    try {
      const ai = new GoogleGenAI({ apiKey: cfg.apiKey });

      const tools = [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }];
      if (cfg.enableGoogleSearch && !disableGoogleSearch) {
        tools.push({ googleSearch: {} });
      }

      const liveConfig = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: cfg.voice || 'Charon',
            },
          },
        },
        systemInstruction: {
          parts: [{ text: buildJarvisSystemPrompt(cfg) }],
        },
        tools,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        contextWindowCompression: {
          slidingWindow: {},
        },
        sessionResumption: resume && this.resumeHandle
          ? { handle: this.resumeHandle }
          : {},
      };

      // thinkingConfig is supported ONLY on gemini-3.8-live-extended-thinking (must be omitted on gemini-3.8-live)
      if (cfg.model === 'gemini-3.8-live-extended-thinking') {
        liveConfig.thinkingConfig = {
          thinkingLevel: cfg.thinkingLevel || 'low',
        };
      }

      this.session = await ai.live.connect({
        model: cfg.model,
        config: liveConfig,
        callbacks: {
          onopen: () => {
            this.connected = true;
            this.connecting = false;
            this.sendJson({
              type: 'live_status',
              status: 'connected',
              model: cfg.model,
              voice: cfg.voice,
              resumed: Boolean(resume && this.resumeHandle),
            });
          },
          onmessage: (message) => {
            this.handleServerMessage(message).catch((err) => {
              console.error('[GeminiLive] Message handler error:', err);
            });
          },
          onerror: (err) => {
            const errMsg = err?.message || String(err || 'Unknown Live API error');
            console.error('[GeminiLive] Error:', errMsg);
            this.sendJson({
              type: 'live_error',
              message: errMsg,
            });
          },
          onclose: (event) => {
            const wasConnected = this.connected;
            this.connected = false;
            this.connecting = false;
            const reason = event?.reason || '';
            const code = event?.code || 1000;
            console.log(`[GeminiLive] Closed (code=${code}, reason=${reason})`);

            // Graceful fallback if googleSearch + tools caused a setup rejection
            if (!wasConnected && !disableGoogleSearch && cfg.enableGoogleSearch && /tool|search|unsupported|invalid/i.test(reason)) {
              console.warn('[GeminiLive] Retrying connection without Google Search grounding...');
              this.connect({ resume: false, disableGoogleSearch: true });
              return;
            }

            if (!this.closedByUser && this.resumeHandle && code !== 1000 && code !== 1008) {
              this.sendJson({
                type: 'live_status',
                status: 'reconnecting',
                message: '세션 재연결 중...',
              });
              setTimeout(() => {
                if (!this.closedByUser) this.connect({ resume: true, disableGoogleSearch });
              }, 800);
              return;
            }

            this.sendJson({
              type: 'live_status',
              status: 'disconnected',
              code,
              reason,
            });
          },
        },
      });
    } catch (err) {
      this.connected = false;
      this.connecting = false;
      const errMsg = err?.message || String(err);
      console.error('[GeminiLive] Connect failed:', errMsg);

      // Retry once without googleSearch if tool schema rejected it
      if (!disableGoogleSearch && cfg.enableGoogleSearch && /search|tool/i.test(errMsg)) {
        return this.connect({ resume, disableGoogleSearch: true });
      }

      this.sendJson({
        type: 'live_status',
        status: 'error',
        message: `Gemini Live 연결 실패: ${errMsg}`,
      });
    }
  }

  async handleServerMessage(message) {
    if (!message) return;

    // 1. Track session resumption handle
    if (message.sessionResumptionUpdate?.newHandle) {
      this.resumeHandle = message.sessionResumptionUpdate.newHandle;
    }

    // 2. Handle GoAway signal gracefully
    if (message.goAway) {
      this.sendJson({
        type: 'live_notice',
        message: '세션 수명 갱신을 위해 곧 자동 재연결됩니다.',
      });
    }

    // 3. Interaction status (gemini-3.8-live-extended-thinking)
    if (message.interactionStatus) {
      this.sendJson({
        type: 'live_interaction_status',
        status: message.interactionStatus,
      });
    }

    // 4. Server content: process ALL parts (audio, text, transcripts, interruption)
    const content = message.serverContent;
    if (content) {
      if (content.interrupted) {
        this.sendJson({ type: 'live_interrupted' });
      }

      if (content.modelTurn?.parts) {
        for (const part of content.modelTurn.parts) {
          if (part.inlineData?.data) {
            this.sendJson({
              type: 'live_audio',
              mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
              data: part.inlineData.data,
            });
          }
          if (part.thought && part.text) {
            this.sendJson({
              type: 'live_thought',
              text: part.text,
            });
          }
        }
      }

      if (content.inputTranscription?.text) {
        this.sendJson({
          type: 'live_transcript',
          role: 'user',
          text: content.inputTranscription.text,
          finished: Boolean(content.inputTranscription.finished),
        });
      }

      if (content.outputTranscription?.text) {
        this.sendJson({
          type: 'live_transcript',
          role: 'assistant',
          text: content.outputTranscription.text,
          finished: Boolean(content.outputTranscription.finished),
        });
      }

      if (content.turnComplete) {
        this.sendJson({ type: 'live_turn_complete' });
      }
    }

    // 5. Tool call cancellation
    if (message.toolCallCancellation?.ids) {
      for (const id of message.toolCallCancellation.ids) {
        this.activeToolCalls.delete(id);
      }
    }

    // 6. Asynchronous non-blocking tool execution
    if (message.toolCall?.functionCalls?.length) {
      for (const call of message.toolCall.functionCalls) {
        this.activeToolCalls.add(call.id);
        this.runAsyncToolCall(call);
      }
    }
  }

  async runAsyncToolCall(call) {
    this.sendJson({
      type: 'tool_start',
      id: call.id,
      name: call.name,
      args: call.args || {},
    });

    let result;
    try {
      result = await executeTool(call.name, call.args || {});
    } catch (err) {
      result = { ok: false, summary: `도구 실행 오류: ${err.message}` };
    }

    // Forward any HUD side effect (timers, protocol switch, memory update, weather)
    if (result.hudEvent) {
      this.sendJson({
        type: 'hud_event',
        event: result.hudEvent,
      });
    }

    this.sendJson({
      type: 'tool_result',
      id: call.id,
      name: call.name,
      ok: result.ok,
      summary: result.summary,
    });

    if (!this.activeToolCalls.has(call.id) || !this.connected || !this.session) {
      return;
    }
    this.activeToolCalls.delete(call.id);

    try {
      this.session.sendToolResponse({
        functionResponses: [
          {
            id: call.id,
            name: call.name,
            response: {
              ok: result.ok,
              summary: result.summary,
              data: result.data || null,
            },
          },
        ],
      });
    } catch (err) {
      console.error('[GeminiLive] Failed to sendToolResponse:', err.message);
    }
  }

  sendAudioChunk(base64Pcm16k) {
    if (!this.connected || !this.session || !base64Pcm16k) return;
    try {
      this.session.sendRealtimeInput({
        audio: {
          data: base64Pcm16k,
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    } catch (err) {
      console.warn('[GeminiLive] sendAudioChunk error:', err.message);
    }
  }

  sendAudioStreamEnd() {
    if (!this.connected || !this.session) return;
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // ignore
    }
  }

  sendVideoFrame(base64Jpeg) {
    if (!this.connected || !this.session || !base64Jpeg) return;
    try {
      this.session.sendRealtimeInput({
        video: {
          data: base64Jpeg,
          mimeType: 'image/jpeg',
        },
      });
    } catch (err) {
      console.warn('[GeminiLive] sendVideoFrame error:', err.message);
    }
  }

  sendText(text) {
    if (!this.connected || !this.session || !text) return;
    try {
      this.session.sendRealtimeInput({ text: String(text) });
    } catch (err) {
      console.warn('[GeminiLive] sendText error:', err.message);
    }
  }

  disconnect() {
    this.closedByUser = true;
    this.activeToolCalls.clear();
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore
      }
      this.session = null;
    }
    this.connected = false;
    this.connecting = false;
    this.sendJson({
      type: 'live_status',
      status: 'disconnected',
      reason: 'user_disconnect',
    });
  }
}

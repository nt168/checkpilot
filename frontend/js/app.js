class CheckPilotApp {
    constructor() {
        this.sessionId = null;
        this.permissionMode = false;
        this.vncConnected = false;
        this.abortController = null;
        this.isProcessing = false;
        this.init();
    }

    init() {
        this.bindEvents();
        this.updateVNCStatus('未开始', false);
        this.bindVNCListener();
    }

    bindVNCListener() {
        window.addEventListener('message', (e) => {
            if (e.data && e.data.type) {
                switch (e.data.type) {
                    case 'vnc_connected':
                        this.updateVNCStatus('已连接', true);
                        this.vncConnected = true;
                        document.getElementById('start-btn').textContent = '测试中';
                        document.getElementById('start-btn').disabled = false;
                        break;
                    case 'vnc_disconnected':
                        this.updateVNCStatus('已断开', false);
                        this.vncConnected = false;
                        break;
                    case 'vnc_error':
                        this.updateVNCStatus('连接错误', false);
                        this.vncConnected = false;
                        break;
                }
            }
        });
    }

    bindEvents() {
        document.getElementById('start-btn').addEventListener('click', () => this.startSession());
        document.getElementById('stop-btn').addEventListener('click', () => this.stopExecution());
        document.getElementById('send-btn').addEventListener('click', () => this.sendMessage());
        document.getElementById('chat-input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.sendMessage();
            }
        });
        document.getElementById('permission-mode').addEventListener('change', (e) => {
            this.permissionMode = e.target.checked;
        });
        document.getElementById('allow-btn').addEventListener('click', () => this.handlePermission(true));
        document.getElementById('deny-btn').addEventListener('click', () => this.handlePermission(false));
    }

    stopExecution() {
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        this.isProcessing = false;
        this.updateProcessingState(false);
        this.addMessage('⏹️ 已停止执行', 'assistant');
    }

    updateProcessingState(processing) {
        this.isProcessing = processing;
        const stopBtn = document.getElementById('stop-btn');
        const sendBtn = document.getElementById('send-btn');
        const chatInput = document.getElementById('chat-input');
        
        stopBtn.style.display = processing ? 'inline-block' : 'none';
        sendBtn.disabled = processing;
        chatInput.disabled = processing;
    }

    async startSession() {
        const btn = document.getElementById('start-btn');
        btn.disabled = true;
        btn.textContent = '连接中...';

        try {
            const configResponse = await fetch('/api/vnc/target');
            const config = await configResponse.json();

            this.updateVNCStatus('正在连接...', false);
            this.showVNCViewer(config.host, config.port, config.password || '');

            const sessionResponse = await fetch('/api/vnc/session', { method: 'POST' });
            const sessionData = await sessionResponse.json();
            this.sessionId = sessionData.session_id;
            console.log('Session created:', this.sessionId);

            btn.textContent = '测试中';
            btn.disabled = false;

        } catch (e) {
            alert('连接失败: ' + e.message);
            btn.disabled = false;
            btn.textContent = '开始测试';
        }
    }

    showVNCViewer(host, port, password) {
        const viewer = document.getElementById('vnc-iframe');
        const passwordParam = password ? '&password=' + encodeURIComponent(password) : '';
        viewer.src = '/noVNC/vnc_proxy.html?host=' + host + '&port=' + port + passwordParam;
    }

    updateVNCStatus(text, connected) {
        const status = document.getElementById('vnc-status');
        status.textContent = text;
        status.className = 'vnc-status' + (connected ? ' connected' : '');
    }

    async sendMessage() {
        if (!this.vncConnected) {
            alert('请先点击"开始测试"连接VNC服务器');
            return;
        }

        const input = document.getElementById('chat-input');
        const message = input.value.trim();

        if (!message) return;

        this.addMessage(message, 'user');
        input.value = '';

        this.updateProcessingState(true);
        this.abortController = new AbortController();

        if (!this.permissionMode) {
            await this.processChat(message, this.abortController.signal);
        }
    }

    async processChat(message, signal) {
        try {
            const response = await fetch('/api/ai/chat', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({session_id: this.sessionId || 1, message: message}),
                signal: signal
            });

            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }

            const result = await response.json();

            if (result.response) {
                this.addMessage(result.response, 'assistant');
            }

            if (result.tool_calls && result.tool_calls.length > 0) {
                await this.executeToolChain(result.tool_calls);
            }
            
            this.updateProcessingState(false);
        } catch (e) {
            if (e.name === 'AbortError') {
                console.log('Request aborted');
                return;
            }
            console.error('Chat error:', e);
            this.addMessage('抱歉，发生错误: ' + e.message, 'assistant');
        }
    }

    async executeToolChain(toolCalls) {
        for (const toolCall of toolCalls) {
            // 检查是否已停止
            if (!this.isProcessing) {
                return;
            }
            
            const toolResult = await this.executeTool(toolCall);
            if (!toolResult) {
                continue;
            }

            if (toolResult.data && toolResult.data.finished) {
                // 更新工具执行结果状态
                const resultEl = document.getElementById('result-' + toolResult.resultId);
                if (resultEl) {
                    resultEl.textContent = '完成';
                }
                this.addMessage('✅ 任务完成: ' + toolResult.data.summary, 'assistant');
                this.updateProcessingState(false);
                return;
            }

            if (toolResult.success) {
                const resultEl = document.getElementById('result-' + toolResult.resultId);
                console.log('Tool result:', toolResult);
                console.log('Looking for element: result-' + toolResult.resultId);
                console.log('Found element:', resultEl);
                if (resultEl) {
                    let resultText = toolResult.message || '成功';
                    resultEl.textContent = resultText;
                }
                if (toolResult.data && toolResult.data.screenshot) {
                    const analysis = toolResult.data.analysis || '';
                    this.addScreenshot(toolResult.data.screenshot, analysis);
                }
            } else {
                const resultEl = document.getElementById('result-' + toolResult.resultId);
                if (resultEl) {
                    resultEl.textContent = '失败: ' + (toolResult.error || toolResult.message);
                }
            }

            // 检查是否已停止
            if (!this.isProcessing) {
                return;
            }

            const continueResponse = await fetch('/api/ai/continue', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    session_id: this.sessionId,
                    tool_name: toolCall.function.name,
                    tool_call_id: toolCall.id,
                    result: {
                        success: toolResult.success,
                        message: toolResult.message || '',
                        data: {
                            analysis: (toolResult.data?.analysis || "")
                        }
                    }
                })
            });

            if (!continueResponse.ok) {
                continue;
            }

            const continueData = await continueResponse.json();

            if (continueData.response) {
                this.addMessage(continueData.response, 'assistant');
            }

            if (!continueData.tool_calls || continueData.tool_calls.length === 0) {
                this.updateProcessingState(false);
                return;
            }

            await this.executeToolChain(continueData.tool_calls);
        }
        // 循环结束，更新状态
        this.updateProcessingState(false);
    }

    async executeTool(toolCall) {
        try {
            let args = {};
            try {
                if (toolCall.function.arguments) {
                    args = JSON.parse(toolCall.function.arguments);
                }
            } catch (e) {
                console.warn('Failed to parse arguments:', toolCall.function.arguments);
            }

            const desc = this.getToolDescription(toolCall.function.name, args);
            const resultId = this.addToolExecution(toolCall.function.name, desc, '执行中...');

            const response = await fetch('/api/ai/execute-tool', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({session_id: this.sessionId || 1, tool_call_id: toolCall.id, tool_name: toolCall.function.name, arguments: args})
            });

            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }

            const result = await response.json();
            return { ...result, resultId: resultId };
        } catch (e) {
            console.error('Tool execution error:', e);
            this.addMessage('工具执行失败: ' + e.message, 'assistant');
            return null;
        }
    }

    getToolDescription(name, args) {
        const descriptions = {
            'take_screenshot': '截取屏幕并分析: ' + (args.prompt || '分析屏幕内容'),
            'click': '点击位置 (' + args.x + ', ' + args.y + ')',
            'double_click': '双击位置 (' + args.x + ', ' + args.y + ')',
            'right_click': '右键点击位置 (' + args.x + ', ' + args.y + ')',
            'move_cursor': '移动鼠标到 (' + args.x + ', ' + args.y + ')',
            'type_text': '输入文本: ' + args.text,
            'press_key': '按下按键: ' + args.key,
            'scroll': '滚动页面 ' + args.direction,
            'finish_session': '任务完成'
        };
        return descriptions[name] || '执行操作';
    }

    getToolDisplayName(name) {
        const displayNames = {
            'take_screenshot': '拍摄截屏',
            'click': '点击',
            'double_click': '双击',
            'right_click': '右键点击',
            'move_cursor': '移动鼠标',
            'type_text': '输入文本',
            'press_key': '按键',
            'press_key_combo': '组合键',
            'scroll': '滚动',
            'finish_session': '完成'
        };
        return displayNames[name] || name;
    }

    addMessage(content, role) {
        const messages = document.getElementById('chat-messages');
        const div = document.createElement('div');
        div.className = 'message ' + role;
        div.innerHTML = '<div class="message-content"><p>' + content + '</p></div>';
        messages.appendChild(div);
        messages.scrollTop = messages.scrollHeight;
    }

    addToolExecution(name, description, status) {
        const messages = document.getElementById('chat-messages');
        const div = document.createElement('div');
        div.className = 'message assistant';
        const uniqueId = name + '-' + Date.now();
        const displayName = this.getToolDisplayName(name);
        div.innerHTML = '<div class="tool-execution"><div class="tool-name">' + displayName + '</div><div>' + description + '</div><div class="tool-result" id="result-' + uniqueId + '">' + status + '</div></div>';
        messages.appendChild(div);
        messages.scrollTop = messages.scrollTop;
        return uniqueId;
    }

    updateToolResult(name, result) {
        const el = document.getElementById('result-' + name);
        if (el) el.textContent = result;
    }

    addScreenshot(screenshot, analysis = '') {
        const messages = document.getElementById('chat-messages');
        const div = document.createElement('div');
        div.className = 'message assistant';
        let analysisHtml = '';
        if (analysis) {
            const preview = analysis.length > 300 ? analysis.substring(0, 300) + '...' : analysis;
            analysisHtml = '<div style="margin-top:8px;font-size:13px;color:#666;line-height:1.5;">' + preview + '</div>';
        }
        div.innerHTML = '<div class="tool-execution"><div class="tool-name">截屏结果</div><img src="data:image/jpeg;base64,' + screenshot + '" style="max-width:100%;border-radius:4px;margin-top:8px;">' + analysisHtml + '</div>';
        messages.appendChild(div);
        messages.scrollTop = messages.scrollHeight;
    }

    async handlePermission(approved) {
        const panel = document.getElementById('permission-requests');
        panel.style.display = 'none';
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.app = new CheckPilotApp();
});

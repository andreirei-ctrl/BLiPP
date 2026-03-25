
// ============================================
// BLiPP C3 - COMPLETE DASHBOARD JS (UPDATED)
// Supports Wi-Fi, Bluetooth, Auto-Reconnect
// ============================================

class BLiPPDashboard {
    constructor() {
        this.ws = null;
        this.connected = false;

        this.btDevice = null;
        this.btChar = null;

        this.connectionMode = 'wifi';

        this.map = null;
        this.deviceMarker = null;
        this.alertEnabled = false;

        this.chart = null;
        this.chartData = {
            labels: [],
            battery: [],
            signal: []
        };

        this.userLat = null;
        this.userLng = null;

        // 🔄 Auto-reconnect
        this.reconnectTimer = null;
        this.reconnectDelay = 3000;
        this.maxReconnectAttempts = 10;
        this.reconnectAttempts = 0;

        this.init();
    }

    // ================= INIT =================
    init() {
        this.initMap();
        this.initChart();
        this.getUserLocation();
        this.bindUI();

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker
                .register('sw.js')
                .then(() => console.log("SW registered"))
                .catch(err => console.log("SW error", err));
        }
    }

    // ================= UI =================
    bindUI() {
        document.getElementById('connectbtn')
            .addEventListener('click', () => this.connect());

        document.querySelectorAll('.ctrl-btn').forEach(btn => {
            btn.addEventListener('click', () =>
                this.sendCommand(btn.dataset.cmd)
            );
        });

        document.getElementById('themeToggle')
            .addEventListener('click', () => this.toggleTheme());

        document.getElementById('wifiMode')
            .addEventListener('click', () => this.setConnectionMode('wifi'));

        document.getElementById('btMode')
            .addEventListener('click', () => this.setConnectionMode('bluetooth'));
    }

    setConnectionMode(mode) {
        this.connectionMode = mode;

        document.getElementById('wifiMode')
            .classList.toggle('active', mode === 'wifi');

        document.getElementById('btMode')
            .classList.toggle('active', mode === 'bluetooth');

        this.showNotification(`Connection mode: ${mode.toUpperCase()}`);
    }

    toggleTheme() {
        document.body.classList.toggle("light-mode");

        document.getElementById("themeToggle").textContent =
            document.body.classList.contains("light-mode") ? "☀️" : "🌙";
    }

    setLoading(state) {
        document.body.classList.toggle("loading", state);
    }

    // ================= MAP =================
    initMap() {
        this.map = L.map('map').setView([14.8136, 121.0450], 15);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap'
        }).addTo(this.map);

        this.deviceMarker = L.circleMarker([14.8136, 121.0450], {
            radius: 15,
            fillColor: '#00ff88',
            color: '#fff',
            weight: 4,
            fillOpacity: 0.8
        }).addTo(this.map)
            .bindPopup(`
                <div style="text-align:center;">
                    <i class="fas fa-key" style="font-size:2rem;color:#00ff88;"></i><br>
                    <strong>BLiPP C3</strong><br>
                    <small>Live GPS</small>
                </div>
            `);
    }

    updateLocation(lat, lng) {
        const pos = [lat, lng];

        this.deviceMarker.setLatLng(pos);
        this.map.panTo(pos, { animate: true, duration: 1.2 });

        this.updateDistance(lat, lng);
    }

    // ================= CONNECTION =================
    connect() {
        if (this.connected) {
            this.ws?.close();

            if (this.btDevice) {
                this.disconnectBluetooth();
            }

            this.clearReconnect();
            return;
        }

        this.reconnectAttempts = 0;

        if (this.connectionMode === 'wifi') {
            this.connectWiFi();
        } else {
            this.connectBluetooth();
        }
    }

    // ---------- Wi-Fi ----------
    connectWiFi() {
        this.setLoading(true);

        if (this.ws && this.ws.readyState === WebSocket.OPEN) return;

        this.ws = new WebSocket('ws://192.168.4.1:81/');

        this.ws.onopen = () => {
            this.setLoading(false);
            this.connected = true;

            this.reconnectAttempts = 0;
            this.clearReconnect();

            this.updateConnectionStatus(true);
            this.showNotification('✅ ESP32 Connected via Wi-Fi!');

            this.requestStatus();
        };

        this.ws.onmessage = e => this.handleMessage(e.data);

        this.ws.onclose = () => {
            this.setLoading(false);
            this.connected = false;

            this.updateConnectionStatus(false);
            this.showNotification('⚠️ Wi-Fi disconnected', 'error');

            this.autoReconnect(() => this.connectWiFi());
        };

        this.ws.onerror = () => {
            this.ws.close();
        };
    }

    // ---------- Bluetooth ----------
    async connectBluetooth() {
        try {
            this.btDevice = await navigator.bluetooth.requestDevice({
                filters: [
                    { services: ['0000ffe0-0000-1000-8000-00805f9b34fb'] }
                ]
            });

            const server = await this.btDevice.gatt.connect();
            const service = await server.getPrimaryService('0000ffe0-0000-1000-8000-00805f9b34fb');
            this.btChar = await service.getCharacteristic('0000ffe1-0000-1000-8000-00805f9b34fb');

            this.connected = true;
            this.reconnectAttempts = 0;
            this.clearReconnect();

            this.updateConnectionStatus(true);
            this.showNotification('✅ ESP32 Connected via Bluetooth!');

            await this.btChar.startNotifications();

            this.btChar.addEventListener('characteristicvaluechanged', e => {
                this.handleMessage(
                    new TextDecoder().decode(e.target.value)
                );
            });

            this.btDevice.addEventListener('gattserverdisconnected', () => {
                this.connected = false;

                this.updateConnectionStatus(false);
                this.showNotification('⚠️ Bluetooth disconnected', 'error');

                this.autoReconnect(() => this.connectBluetooth());
            });

        } catch (e) {
            console.error(e);
            this.showNotification('⚠️ Bluetooth connection failed', 'error');

            this.autoReconnect(() => this.connectBluetooth());
        }
    }

    disconnectBluetooth() {
        if (this.btDevice?.gatt.connected) {
            this.btDevice.gatt.disconnect();
        }

        this.connected = false;
        this.updateConnectionStatus(false);

        this.showNotification('⚠️ Bluetooth disconnected', 'error');
    }

    // ================= AUTO RECONNECT =================
    autoReconnect(connectFn) {
        if (this.reconnectTimer) return;

        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            this.showNotification('❌ Max reconnect attempts reached', 'error');
            return;
        }

        this.reconnectTimer = setInterval(() => {
            this.reconnectAttempts++;

            console.log(`Reconnect attempt ${this.reconnectAttempts}`);

            this.updateConnectionStatus(false);
            connectFn();

        }, this.reconnectDelay);
    }

    clearReconnect() {
        clearInterval(this.reconnectTimer);
        this.reconnectTimer = null;
    }

    // ================= COMMAND =================
    sendCommand(cmd) {
        if (!this.connected) {
            this.showNotification('Connect first!', 'error');
            return;
        }

        if (this.connectionMode === 'wifi') {
            this.ws.send(JSON.stringify({ cmd }));
        } else {
            this.btChar.writeValue(
                new TextEncoder().encode(cmd)
            );
        }

        this.showNotification(`${cmd} → ESP32`);
        this.vibrate();
    }

    // ================= DATA =================
    handleMessage(data) {
        try {
            const msg = JSON.parse(data);
            const now = new Date().toLocaleTimeString();

            if (msg.battery !== undefined) {
                this.updateBattery(msg.battery);
                this.chartData.labels.push(now);
                this.chartData.battery.push(msg.battery);
            }

            if (msg.rssi !== undefined) {
                document.getElementById('signalval').textContent =
                    `${msg.rssi} dBm`;

                this.chartData.signal.push(msg.rssi);

                const bars = document.querySelectorAll('#signalbars span');

                const level = Math.min(
                    4,
                    Math.max(1, Math.floor((msg.rssi + 100) / 10))
                );

                bars.forEach((b, i) =>
                    b.classList.toggle("active", i < level)
                );
            }

            if (msg.alert !== undefined) this.updateAlert(msg.alert);
            if (msg.powered !== undefined) this.updatePower(msg.powered);
            if (msg.lat && msg.lng) this.updateLocation(msg.lat, msg.lng);

            if (this.chartData.labels.length > 10) {
                this.chartData.labels.shift();
                this.chartData.battery.shift();
                this.chartData.signal.shift();
            }

            this.chart.update();

        } catch (e) {
            console.error('JSON Error:', e);
        }
    }

    // ================= CHART =================
    initChart() {
        const ctx = document.getElementById('statsChart');

        this.chart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: this.chartData.labels,
                datasets: [
                    {
                        label: 'Battery (V)',
                        data: this.chartData.battery,
                        borderWidth: 2,
                        tension: 0.3
                    },
                    {
                        label: 'Signal (dBm)',
                        data: this.chartData.signal,
                        borderWidth: 2,
                        tension: 0.3
                    }
                ]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        labels: { color: 'white' }
                    }
                },
                scales: {
                    x: { ticks: { color: 'white' } },
                    y: { ticks: { color: 'white' } }
                }
            }
        });
    }

    // ================= DISTANCE =================
    getUserLocation() {
        navigator.geolocation.getCurrentPosition(pos => {
            this.userLat = pos.coords.latitude;
            this.userLng = pos.coords.longitude;
        });
    }

    updateDistance(lat, lng) {
        if (!this.userLat) return;

        const dist = this.calculateDistance(
            this.userLat,
            this.userLng,
            lat,
            lng
        );

        document.getElementById('distance').textContent =
            dist < 1000
                ? `${Math.round(dist)} m`
                : `${(dist / 1000).toFixed(2)} km`;

        if (dist > 20 && this.alertEnabled) {
            this.showNotification('🚨 Device moving away!', 'error');
        }
    }

    calculateDistance(lat1, lon1, lat2, lon2) {
        const R = 6371e3;

        const φ1 = lat1 * Math.PI / 180;
        const φ2 = lat2 * Math.PI / 180;

        const Δφ = (lat2 - lat1) * Math.PI / 180;
        const Δλ = (lon2 - lon1) * Math.PI / 180;

        const a =
            Math.sin(Δφ / 2) ** 2 +
            Math.cos(φ1) *
            Math.cos(φ2) *
            Math.sin(Δλ / 2) ** 2;

        return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
    }

    // ================= UI UPDATE =================
    updateBattery(voltage) {
        const percent = Math.max(
            0,
            Math.min(100, ((voltage - 3.0) / 1.2) * 100)
        );

        document.getElementById('battvalue').textContent =
            `${voltage.toFixed(2)}V`;

        document.getElementById('battbar').style.width =
            `${percent}%`;

        document.getElementById('battcard')
            .classList.add('connected');
    }

    updateAlert(enabled) {
        this.alertEnabled = enabled;

        const status = document.getElementById('alertstatus');
        const icon = document.getElementById('alerticn');
        const ind = document.getElementById('alertind');

        if (enabled) {
            status.textContent = 'ON';
            status.style.color = '#00ff88';

            icon.className = 'fas fa-bell-slash';
            ind.classList.add('connected');

        } else {
            status.textContent = 'OFF';
            status.style.color = '#ff6b6b';

            icon.className = 'fas fa-bell';
            ind.classList.remove('connected');
        }
    }

    updatePower(powered) {
        const onBtn = document.querySelector('.poweron');
        const offBtn = document.querySelector('.poweroff');

        onBtn.style.opacity = powered ? '0.5' : '1';
        offBtn.style.opacity = powered ? '1' : '0.5';
    }

    requestStatus() {
        this.sendCommand('STATUS');
    }

    updateConnectionStatus(connected) {
        const btn = document.getElementById('connectbtn');
        const dot = document.getElementById('statusdot');
        const text = document.getElementById('statustext');
        const cards = document.querySelectorAll('.card');

        if (connected) {
            btn.innerHTML = '<i class="fas fa-plug"></i> Disconnect';
            btn.classList.add('connected');

            text.textContent = 'Live';
            dot.classList.add('connected');

            document.getElementById('ipinfo').textContent =
                this.connectionMode === 'wifi'
                    ? '(192.168.4.1:81)'
                    : '(Bluetooth)';

            cards.forEach(c => c.classList.add('connected'));

        } else {
            btn.innerHTML = '<i class="fas fa-plug"></i> Connect ESP32';
            btn.classList.remove('connected');

            text.textContent = 'Reconnecting...';
            dot.classList.remove('connected');

            document.getElementById('ipinfo').textContent = '';

            cards.forEach(c => c.classList.remove('connected'));
        }
    }

    showNotification(message, type = 'success') {
        const toast = document.createElement('div');

        toast.className = `toast ${type}`;
        toast.innerHTML = message;

        document.body.appendChild(toast);

        setTimeout(() => toast.classList.add('show'), 50);

        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        }, 3000);
    }

    vibrate() {
        if (navigator.vibrate) navigator.vibrate(50);
    }
}

// ================= START =================
const dashboard = new BLiPPDashboard();


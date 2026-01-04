// Replace with your Mapbox token
mapboxgl.accessToken = "pk.eyJ1IjoidmFyc2hpbmktNTAxIiwiYSI6ImNtanJ5YTBkODQ3NWYzY3F6MTM2aWw3dXcifQ.8-RbB2q5T3JNbUH1QM4ArQ";

// ============ STATE MANAGEMENT ============
let state = {
    restaurant: null,
    customer: null,
    order: null,
    rider: {
        id: "Rider-1",
        name: "Vijay",
        coords: [78.4483, 17.4065], // Kukatpally
        status: "available"
    },
    currentRoute: null,
    alternativeRoutes: [],
    rerouteCount: 0,
    rerouteHistory: []
};

// Map markers
let markers = {
    restaurant: null,
    customer: null,
    rider: null
};

// ============ MAP INITIALIZATION ============
const map = new mapboxgl.Map({
    container: "map",
    style: "mapbox://styles/mapbox/streets-v12",
    center: [78.4867, 17.3850],
    zoom: 11
});

map.addControl(new mapboxgl.NavigationControl());

// Add traffic layer
map.on('load', () => {
    map.addSource('mapbox-traffic', {
        type: 'vector',
        url: 'mapbox://mapbox.mapbox-traffic-v1'
    });

    map.addLayer({
        id: 'traffic',
        type: 'line',
        source: 'mapbox-traffic',
        'source-layer': 'traffic',
        paint: {
            'line-width': 4,
            'line-color': [
                'case',
                ['==', ['get', 'congestion'], 'low'], '#26de81',
                ['==', ['get', 'congestion'], 'moderate'], '#ffa502',
                ['==', ['get', 'congestion'], 'heavy'], '#ff4757',
                ['==', ['get', 'congestion'], 'severe'], '#8b0000',
                '#26de81'
            ]
        }
    });
});

// ============ UTILITY FUNCTIONS ============
function formatTime(seconds) {
    const mins = Math.round(seconds / 60);
    return `${mins} min`;
}

function formatDistance(meters) {
    if (meters >= 1000) return `${(meters/1000).toFixed(1)} km`;
    return `${Math.round(meters)} m`;
}

function getCurrentTime() {
    return new Date().toLocaleTimeString('en-US', { 
        hour: '2-digit', 
        minute: '2-digit' 
    });
}

function addNotification(message, type = 'info') {
    const container = document.getElementById('notifications');
    const notification = document.createElement('div');
    notification.className = `notification-item ${type}`;
    notification.innerHTML = `
        ${message}
        <div class="notification-time">${getCurrentTime()}</div>
    `;
    
    container.insertBefore(notification, container.firstChild);
    
    // Keep only last 10
    while (container.children.length > 10) {
        container.removeChild(container.lastChild);
    }
}

// ============ GEOCODING ============
async function geocode(place) {
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(place)}.json?access_token=${mapboxgl.accessToken}&limit=1`;
    
    try {
        const response = await fetch(url);
        const data = await response.json();
        
        if (!data.features || data.features.length === 0) {
            throw new Error("Location not found");
        }
        
        return data.features[0].center;
    } catch (error) {
        addNotification(`❌ Error: ${error.message}`, 'alert');
        throw error;
    }
}

// ============ ROUTING ============
async function getRoutes(start, end) {
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${start[0]},${start[1]};${end[0]},${end[1]}?alternatives=true&geometries=geojson&overview=full&steps=true&access_token=${mapboxgl.accessToken}`;
    
    try {
        const response = await fetch(url);
        const data = await response.json();
        
        if (!data.routes || data.routes.length === 0) {
            throw new Error("No routes found");
        }
        
        return data.routes;
    } catch (error) {
        addNotification(`❌ Routing error: ${error.message}`, 'alert');
        throw error;
    }
}

function clearRoutes() {
    const layerIds = ['route-current', 'route-alt-1', 'route-alt-2', 'route-reroute-alt-0', 'route-reroute-alt-1', 'route-reroute-alt-2'];
    layerIds.forEach(id => {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
    });
}

function drawRoute(route, layerId, color, width) {
    if (map.getLayer(layerId)) map.removeLayer(layerId);
    if (map.getSource(layerId)) map.removeSource(layerId);
    
    map.addSource(layerId, {
        type: 'geojson',
        data: {
            type: 'Feature',
            geometry: route.geometry
        }
    });
    
    map.addLayer({
        id: layerId,
        type: 'line',
        source: layerId,
        paint: {
            'line-color': color,
            'line-width': width
        }
    });
}

function analyzeTraffic(route) {
    const speed = (route.distance / route.duration) * 3.6; // km/h
    
    if (speed > 50) {
        return { level: "Light Traffic", icon: "🟢", color: "#26de81", message: "Clear roads" };
    } else if (speed > 30) {
        return { level: "Moderate Traffic", icon: "🟡", color: "#ffa502", message: "Some congestion" };
    } else if (speed > 15) {
        return { level: "Heavy Traffic", icon: "🟠", color: "#ff6348", message: "Significant delays" };
    } else {
        return { level: "Severe Traffic", icon: "🔴", color: "#ff4757", message: "Major congestion" };
    }
}

// ============ UI UPDATES ============
function updateStats() {
    if (state.currentRoute) {
        document.getElementById('statETA').textContent = formatTime(state.currentRoute.duration);
        document.getElementById('statDistance').textContent = formatDistance(state.currentRoute.distance);
    }
    
    document.getElementById('statReroutes').textContent = state.rerouteCount;
    
    let status = 'Pending';
    if (state.order && state.rider.status === 'busy') status = 'In Progress';
    if (!state.order) status = 'No Order';
    
    document.getElementById('statStatus').textContent = status;
}

// NEW: Display ranked routes
function displayRankedRoutes(routes) {
    const container = document.getElementById('routeInfo');
    
    const traffic = analyzeTraffic(routes[0]);
    
    let html = `
        <div class="traffic-analysis">
            <strong>🚦 Current Traffic</strong>
            <div class="traffic-level">
                <span class="traffic-icon">${traffic.icon}</span>
                <div>
                    <div style="font-weight:600;color:${traffic.color};">${traffic.level}</div>
                    <div style="font-size:11px;color:#666;">${traffic.message}</div>
                </div>
            </div>
        </div>
        
        <div style="background:#e8f5e9;padding:12px;border-radius:8px;margin-bottom:15px;text-align:center;">
            <strong style="color:#2e7d32;">📊 Route Rankings</strong>
            <div style="font-size:12px;color:#666;margin-top:4px;">Sorted by fastest ETA</div>
        </div>
    `;
    
    routes.forEach((route, i) => {
        const rank = i + 1;
        const timeDiff = i > 0 ? ` (+${formatTime(route.duration - routes[0].duration)} slower)` : '';
        
        let badge = '';
        let borderColor = '#888';
        
        if (i === 0) {
            badge = '<span class="route-badge best">⭐ RECOMMENDED</span>';
            borderColor = '#26de81';
        } else if (i === 1) {
            badge = '<span style="background:#ffa502;color:white;padding:3px 8px;border-radius:12px;font-size:10px;font-weight:bold;margin-left:6px;">🥈 2ND BEST</span>';
            borderColor = '#ffa502';
        } else if (i === 2) {
            badge = '<span style="background:#ff6b6b;color:white;padding:3px 8px;border-radius:12px;font-size:10px;font-weight:bold;margin-left:6px;">🥉 3RD OPTION</span>';
            borderColor = '#ff6b6b';
        }
        
        html += `
            <div class="route-option ${i === 0 ? 'selected' : ''}" 
                 data-index="${i}" 
                 style="border-left:5px solid ${borderColor};position:relative;">
                <div style="display:flex;justify-content:space-between;align-items:start;">
                    <div>
                        <strong style="font-size:15px;">Rank ${rank}</strong>
                        ${badge}
                    </div>
                    <div style="font-size:20px;">${i === 0 ? '👑' : ''}</div>
                </div>
                <div class="route-metrics" style="margin-top:8px;">
                    <span style="font-weight:600;">📏 ${formatDistance(route.distance)}</span>
                    <span style="font-weight:600;">⏱ ${formatTime(route.duration)}</span>
                </div>
                ${timeDiff ? `<div style="color:#ff6b6b;font-size:12px;margin-top:4px;font-weight:600;">${timeDiff}</div>` : 
                             `<div style="color:#26de81;font-size:12px;margin-top:4px;font-weight:600;">✓ Fastest route</div>`}
            </div>
        `;
    });
    
    html += `
        <div style="background:#fff3cd;padding:10px;border-radius:6px;margin-top:12px;border-left:3px solid #ffa502;">
            <small style="color:#856404;">💡 Click any route to preview. System recommends Rank 1.</small>
        </div>
    `;
    
    container.innerHTML = html;
    
    // Add click handlers
    container.querySelectorAll('.route-option').forEach(opt => {
        opt.addEventListener('click', () => {
            const index = parseInt(opt.dataset.index);
            previewRoute(routes, index);
        });
    });
}

// Preview route
function previewRoute(routes, index) {
    clearRoutes();
    
    // Highlight selected
    drawRoute(routes[index], 'route-current', index === 0 ? '#1DB954' : index === 1 ? '#ffa502' : '#ff6b6b', 6);
    
    // Show others faded
    routes.forEach((route, i) => {
        if (i !== index) {
            const layerId = `route-alt-${i}`;
            if (map.getLayer(layerId)) map.removeLayer(layerId);
            if (map.getSource(layerId)) map.removeSource(layerId);
            
            map.addSource(layerId, {
                type: 'geojson',
                data: { type: 'Feature', geometry: route.geometry }
            });
            
            map.addLayer({
                id: layerId,
                type: 'line',
                source: layerId,
                paint: {
                    'line-color': '#ccc',
                    'line-width': 3,
                    'line-dasharray': [2, 2],
                    'line-opacity': 0.5
                }
            });
        }
    });
    
    document.querySelectorAll('.route-option').forEach((opt, i) => {
        opt.classList.toggle('selected', i === index);
    });
    
    addNotification(`Previewing Rank ${index + 1} route - ETA: ${formatTime(routes[index].duration)}`, 'info');
}

// ============ RE-ROUTING ============
async function handleRerouteRequest(reason) {
    const reasonMessages = {
        'heavy_traffic': '🚗 Heavy traffic detected',
        'road_closed': '🚧 Road closure reported',
        'accident': '⚠️ Accident on route',
        'weather': '🌧️ Weather conditions',
        'poor_route': '🗺️ Route quality issue',
        'vehicle_issue': '🛵 Vehicle problem'
    };
    
    const reasonText = reasonMessages[reason] || 'Issue reported';
    
    addNotification(`${reasonText} - Re-routing from current position...`, 'warning');
    
    // Show modal
    const modal = document.getElementById('rerouteModal');
    modal.classList.add('show');
    document.getElementById('rerouteMessage').textContent = 
        `⚠️ ${reasonText}! Finding alternative route from rider's current location...`;
    
    try {
        // Simulate rider movement (30% along route)
        const currentRouteCoords = state.currentRoute.geometry.coordinates;
        const progressIndex = Math.floor(currentRouteCoords.length * 0.3);
        const riderCurrentPosition = currentRouteCoords[progressIndex];
        
        // Update rider position
        state.rider.coords = riderCurrentPosition;
        if (markers.rider) {
            markers.rider.setLngLat(riderCurrentPosition);
        }
        
        addNotification(`📍 Rider position updated on map`, 'info');
        
        // Calculate NEW routes from current position
        const newRoutes = await getRoutes(riderCurrentPosition, state.customer.coords);
        
        // Use 2nd best route
        const newRoute = newRoutes.length > 1 ? newRoutes[1] : newRoutes[0];
        
        const oldETA = state.currentRoute.duration;
        const newETA = newRoute.duration;
        
        setTimeout(() => {
            document.getElementById('rerouteComparison').innerHTML = `
                <div style="background:#fff3cd;padding:12px;border-radius:8px;margin-bottom:12px;border-left:4px solid #ff4757;">
                    <strong>🚨 Issue:</strong> ${reasonText}
                </div>
                <div class="route-comparison old">
                    <div>
                        <strong>Original Route</strong><br/>
                        <span style="color:#999;">❌ Abandoned due to ${reason.replace('_', ' ')}</span><br/>
                        <span style="color:#666;font-size:12px;">Remaining: ${formatTime(oldETA)}</span>
                    </div>
                </div>
                <div class="route-comparison new">
                    <div>
                        <strong>New Route (2nd Best Alternative)</strong><br/>
                        <span style="color:#26de81;">✅ From current rider position</span><br/>
                        <span style="color:#333;font-size:12px;font-weight:600;">ETA: ${formatTime(newETA)}</span>
                    </div>
                </div>
                <div style="text-align:center;margin-top:12px;padding:12px;background:#e8f5e9;border-radius:8px;border:2px solid #26de81;">
                    <strong style="color:#2e7d32;">🔄 Route Changed Dynamically!</strong>
                </div>
            `;
            
            setTimeout(() => {
                modal.classList.remove('show');
                
                // Update state
                const oldRouteInfo = {
                    duration: formatTime(oldETA),
                    distance: formatDistance(state.currentRoute.distance)
                };
                
                state.currentRoute = newRoute;
                state.rerouteCount++;
                
                // Add to history
                state.rerouteHistory.push({
                    reason: reasonText,
                    time: getCurrentTime(),
                    oldETA: oldRouteInfo.duration,
                    newETA: formatTime(newETA),
                    fromLocation: '📍 Rider current position'
                });
                
                // VISUAL UPDATE - Orange route
                clearRoutes();
                drawRoute(newRoute, 'route-current', '#FF6B35', 7);
                
                // Pulse effect
                setTimeout(() => {
                    if (map.getLayer('route-current')) {
                        map.setPaintProperty('route-current', 'line-width', 9);
                        setTimeout(() => {
                            map.setPaintProperty('route-current', 'line-width', 7);
                        }, 500);
                    }
                }, 100);
                
                // Show alternatives
                newRoutes.forEach((route, i) => {
                    if (route !== newRoute) {
                        const layerId = `route-reroute-alt-${i}`;
                        if (map.getLayer(layerId)) map.removeLayer(layerId);
                        if (map.getSource(layerId)) map.removeSource(layerId);
                        
                        map.addSource(layerId, {
                            type: 'geojson',
                            data: { type: 'Feature', geometry: route.geometry }
                        });
                        
                        map.addLayer({
                            id: layerId,
                            type: 'line',
                            source: layerId,
                            paint: {
                                'line-color': '#ccc',
                                'line-width': 3,
                                'line-dasharray': [3, 3],
                                'line-opacity': 0.6
                            }
                        });
                    }
                });
                
                displayRankedRoutes(newRoutes);
                updateRerouteHistory();
                updateStats();
                
                addNotification(
                    `✅ ROUTE CHANGED! Now following 2nd best route. New ETA: ${formatTime(newETA)}`,
                    'success'
                );
                
                document.getElementById('activeOrderInfo').innerHTML = `
                    <div><strong>Order #${state.order.id}</strong></div>
                    <div>👤 ${state.order.customerName}</div>
                    <div>📍 ${state.order.customerAddress}</div>
                    <div>🔥 Priority: ${state.order.priority}</div>
                    <div>⏱ Updated ETA: ${formatTime(newETA)}</div>
                    <div style="margin-top:8px;padding:8px;background:rgba(255,107,53,0.2);border-radius:6px;border:2px solid #FF6B35;">
                        🔄 <strong>RE-ROUTED</strong> (Orange path)<br/>
                        <small>Using alternative from current location</small>
                    </div>
                `;
                
            }, 2500);
        }, 2000);
        
    } catch (error) {
        modal.classList.remove('show');
        addNotification(`❌ Failed to calculate alternative route`, 'alert');
    }
}

function updateRerouteHistory() {
    const container = document.getElementById('rerouteHistory');
    
    if (state.rerouteHistory.length === 0) {
        container.innerHTML = '<p class="empty-msg">No re-routes yet</p>';
        return;
    }
    
    container.innerHTML = state.rerouteHistory.map((item, i) => `
        <div class="reroute-item">
            <div class="reroute-reason">${item.reason}</div>
            <div style="font-size:12px;color:#666;margin-top:4px;">
                📍 From: ${item.fromLocation || 'Restaurant'}
            </div>
            <div style="margin-top:4px;">
                Previous ETA: ${item.oldETA} → New ETA: ${item.newETA}
            </div>
            <div class="reroute-time">${item.time}</div>
        </div>
    `).reverse().join('');
}

// ============ EVENT HANDLERS ============
document.addEventListener('DOMContentLoaded', () => {
    let selectedPriority = null;
    
    // Priority selection
    document.querySelectorAll('.priority-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.priority-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedPriority = btn.dataset.priority;
        });
    });
    
    // Step 1: Set Restaurant
    document.getElementById('setRestaurant').addEventListener('click', async () => {
        const location = document.getElementById('restaurant').value.trim();
        
        if (!location) {
            addNotification('⚠️ Please enter restaurant location', 'warning');
            return;
        }
        
        try {
            const coords = await geocode(location);
            state.restaurant = { location, coords };
            
            if (markers.restaurant) markers.restaurant.remove();
            
            markers.restaurant = new mapboxgl.Marker({ color: '#10b981' })
                .setLngLat(coords)
                .setPopup(new mapboxgl.Popup().setHTML(`<strong>🏪 Restaurant</strong><br/>${location}`))
                .addTo(map);
            
            map.flyTo({ center: coords, zoom: 13 });
            
            document.getElementById('restaurantStatus').innerHTML = 
                '<div class="status-success">✅ Restaurant location set</div>';
            
            document.getElementById('createOrder').disabled = false;
            
            addNotification('✅ Restaurant location set successfully', 'success');
            
        } catch (error) {
            document.getElementById('restaurantStatus').innerHTML = 
                '<div class="status-error">❌ Location not found</div>';
        }
    });
    
    // Step 2: Create Order
    document.getElementById('createOrder').addEventListener('click', async () => {
        const name = document.getElementById('customerName').value.trim();
        const address = document.getElementById('customerAddress').value.trim();
        
        if (!name || !address || !selectedPriority) {
            addNotification('⚠️ Please fill all fields and select priority', 'warning');
            return;
        }
        
        try {
            const coords = await geocode(address);
            state.customer = { name, address, coords };
            state.order = {
                id: 1,
                customerName: name,
                customerAddress: address,
                priority: selectedPriority,
                status: 'created'
            };
            
            if (markers.customer) markers.customer.remove();
            
            markers.customer = new mapboxgl.Marker({ color: '#ef4444' })
                .setLngLat(coords)
                .setPopup(new mapboxgl.Popup().setHTML(`<strong>📦 Delivery</strong><br/>${name}<br/>${address}`))
                .addTo(map);
            
            const bounds = new mapboxgl.LngLatBounds();
            bounds.extend(state.restaurant.coords);
            bounds.extend(coords);
            map.fitBounds(bounds, { padding: 80 });
            
            document.getElementById('orderStatus').innerHTML = 
                '<div class="status-success">✅ Order created successfully</div>';
            
            document.getElementById('calculateRoutes').disabled = false;
            
            addNotification(`✅ Order created for ${name}`, 'success');
            
        } catch (error) {
            document.getElementById('orderStatus').innerHTML = 
                '<div class="status-error">❌ Invalid customer address</div>';
        }
    });
    
    // Step 3A: Calculate Routes
    document.getElementById('calculateRoutes').addEventListener('click', async () => {
        addNotification('🔄 Calculating all possible routes...', 'info');
        
        try {
            const routes = await getRoutes(state.restaurant.coords, state.customer.coords);
            
            state.alternativeRoutes = routes;
            
            clearRoutes();
            
            // Draw main route
            drawRoute(routes[0], 'route-current', '#1DB954', 6);
            
            // Draw alternatives
            routes.slice(1).forEach((route, i) => {
                const layerId = `route-alt-${i + 1}`;
                if (map.getLayer(layerId)) map.removeLayer(layerId);
                if (map.getSource(layerId)) map.removeSource(layerId);
                
                map.addSource(layerId, {
                    type: 'geojson',
                    data: { type: 'Feature', geometry: route.geometry }
                });
                
                map.addLayer({
                    id: layerId,
                    type: 'line',
                    source: layerId,
                    paint: {
                        'line-color': '#888',
                        'line-width': 4,
                        'line-dasharray': [2, 2]
                    }
                });
            });
            
            displayRankedRoutes(routes);
            
            document.getElementById('assignRider').style.display = 'block';
            document.getElementById('assignRider').disabled = false;
            
            addNotification(`✅ Found ${routes.length} possible routes. Review and assign rider.`, 'success');
            
        } catch (error) {
            addNotification('❌ Failed to calculate routes', 'alert');
        }
    });
    
    // Step 3B: Assign Rider
    document.getElementById('assignRider').addEventListener('click', async () => {
        addNotification('🚴 Assigning rider to best route...', 'info');
        
        try {
            const routes = state.alternativeRoutes;
            state.currentRoute = routes[0];
            state.rider.status = 'busy';
            state.order.status = 'assigned';
            
            state.rider.coords = state.restaurant.coords;
            
            if (markers.rider) markers.rider.remove();
            
            const el = document.createElement('div');
            el.style.cssText = `
                width:40px;height:40px;background:#3b82f6;border-radius:50%;
                border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.3);
                display:flex;align-items:center;justify-content:center;
                font-size:20px;
            `;
            el.innerHTML = '🚴';
            
            markers.rider = new mapboxgl.Marker(el)
                .setLngLat(state.rider.coords)
                .setPopup(new mapboxgl.Popup().setHTML(`<strong>${state.rider.name}</strong><br/>Status: On Delivery`))
                .addTo(map);
            
            clearRoutes();
            drawRoute(routes[0], 'route-current', '#1DB954', 6);
            
            updateStats();
            
            document.querySelector('.rider-status-badge').textContent = 'On Delivery';
            document.querySelector('.rider-status-badge').classList.remove('available');
            document.querySelector('.rider-status-badge').classList.add('busy');
            
            document.getElementById('activeOrderSection').style.display = 'block';
            document.getElementById('activeOrderInfo').innerHTML = `
                <div><strong>Order #${state.order.id}</strong></div>
                <div>👤 ${state.order.customerName}</div>
                <div>📍 ${state.order.customerAddress}</div>
                <div>🔥 Priority: ${state.order.priority}</div>
                <div>⏱ ETA: ${formatTime(state.currentRoute.duration)}</div>
                <div style="margin-top:8px;padding:8px;background:rgba(255,255,255,0.2);border-radius:6px;">
                    📍 Using: <strong>Rank 1 Route (Fastest)</strong>
                </div>
            `;
            
            document.getElementById('riderHelpPanel').style.display = 'block';
            
            document.getElementById('calculateRoutes').disabled = true;
            document.getElementById('calculateRoutes').textContent = '✅ Routes Calculated';
            document.getElementById('assignRider').style.display = 'none';
            
            addNotification('✅ Rider assigned! Delivery started on Rank 1 route', 'success');
            
        } catch (error) {
            addNotification('❌ Failed to assign rider', 'alert');
        }
    });
    
    // Help buttons
    document.querySelectorAll('.help-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const reason = btn.dataset.reason;
            handleRerouteRequest(reason);
        });
    });
    
    // Traffic toggle
    let trafficVisible = true;
    document.getElementById('toggleTraffic').addEventListener('click', () => {
        trafficVisible = !trafficVisible;
        
        if (map.getLayer('traffic')) {
            map.setLayoutProperty('traffic', 'visibility', trafficVisible ? 'visible' : 'none');
        }
        
        document.getElementById('toggleTraffic').classList.toggle('active', trafficVisible);
        addNotification(
            trafficVisible ? '🚦 Traffic layer enabled' : 'Traffic layer disabled',
            'info'
        );
    });
    
    // Initialize
    updateStats();
});
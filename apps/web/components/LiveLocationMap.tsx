"use client";

import { useState, useEffect } from "react";

interface LiveLocationMapProps {
  latitude: number;
  longitude: number;
  accuracy?: number;
  userName?: string;
  isSharing?: boolean;
  isEmergency?: boolean;
  height?: number | string;
  showControls?: boolean;
}

export default function LiveLocationMap({
  latitude,
  longitude,
  accuracy = 10,
  userName = "You",
  isSharing = true,
  isEmergency = false,
  height = 360,
  showControls = true,
}: LiveLocationMapProps) {
  const [zoomLevel, setZoomLevel] = useState(16);
  const [copied, setCopied] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);

  // Compute bounding box for OpenStreetMap embed based on zoom
  const delta = 0.004 * Math.pow(1.8, 16 - zoomLevel);
  const minLon = longitude - delta * 1.4;
  const minLat = latitude - delta;
  const maxLon = longitude + delta * 1.4;
  const maxLat = latitude + delta;

  const osmUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${minLon.toFixed(6)}%2C${minLat.toFixed(6)}%2C${maxLon.toFixed(6)}%2C${maxLat.toFixed(6)}&layer=mapnik&marker=${latitude.toFixed(6)}%2C${longitude.toFixed(6)}`;

  const googleMapsUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;

  function handleCopyCoordinates() {
    const text = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

  function handleZoomIn() {
    setZoomLevel((prev) => Math.min(prev + 1, 19));
  }

  function handleZoomOut() {
    setZoomLevel((prev) => Math.max(prev - 1, 12));
  }

  function handleRecenter() {
    setZoomLevel(16);
  }

  useEffect(() => {
    setMapLoaded(false);
    const timer = setTimeout(() => setMapLoaded(true), 400);
    return () => clearTimeout(timer);
  }, [latitude, longitude, zoomLevel]);

  return (
    <div className="map-wrapper" style={{ height }}>
      {/* OpenStreetMap iframe */}
      <iframe
        title="Live Location Map"
        src={osmUrl}
        className="map-iframe"
        loading="lazy"
      />

      {/* Accuracy & Status Badge */}
      <div className="map-badge-overlay">
        <span
          className={`map-status-pill ${
            isEmergency ? "emergency" : isSharing ? "active" : "paused"
          }`}
        >
          <span className="pulse-dot" />
          {isEmergency
            ? "🚨 SOS Emergency Broadcast"
            : isSharing
            ? "Live GPS Tracking"
            : "Sharing Paused"}
        </span>

        {accuracy ? (
          <span className="map-accuracy-pill">
            ±{Math.round(accuracy)}m precision
          </span>
        ) : null}
      </div>

      {/* Floating Center Marker Avatar Tag */}
      <div className="map-center-indicator">
        <div className={`map-beacon ${isEmergency ? "beacon-emergency" : ""}`}>
          <div className="beacon-ring" />
          <div className="beacon-core">📍</div>
        </div>
        <div className="beacon-label">
          <strong>{userName}</strong>
          <span>Live</span>
        </div>
      </div>

      {/* Map Control Buttons */}
      {showControls && (
        <div className="map-controls-overlay">
          <div className="map-button-group">
            <button
              type="button"
              className="map-btn"
              title="Zoom In"
              onClick={handleZoomIn}
            >
              +
            </button>
            <button
              type="button"
              className="map-btn"
              title="Zoom Out"
              onClick={handleZoomOut}
            >
              −
            </button>
            <button
              type="button"
              className="map-btn"
              title="Recenter"
              onClick={handleRecenter}
            >
              🎯
            </button>
          </div>

          <div className="map-actions-bottom">
            <button
              type="button"
              className="map-action-btn"
              onClick={handleCopyCoordinates}
              title="Copy GPS coordinates"
            >
              {copied ? "✓ Copied" : "📋 Copy Lat/Lng"}
            </button>

            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="map-action-btn"
              title="Open full view in Google Maps"
            >
              🗺️ Google Maps ↗
            </a>

            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="map-action-btn primary"
              title="Get live directions"
            >
              🧭 Navigate ↗
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

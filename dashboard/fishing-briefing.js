/* ============================================================================
 * FishEdge Dashboard — Synthetic Fishing Briefing & SAR Front Overlay
 *
 * Pure client-side module matching livefishedge/fishedge-site conventions
 * (OpenLayers 10.4.0, IIFE, no build step, zero network tracking).
 *
 * Attaches (edges only — NO full grayscale SAR scan rasters):
 *   1. OpenLayers Vector layers:
 *      - zIndex 61: Live Color Breaks (NowChl gradient walls)
 *      - zIndex 62: Verified SAR Front edges (High / Medium / Low Clouded)
 *      - zIndex 63: Live Temp Breaks (NowSST v2 seam-guarded + basin fallback)
 *      - zIndex 64: Floating Weedlines v5 (Confirmed / Likely)
 *   2. Fishing-only hover tooltips (pointermove) & top-down click breakdown/detail cards.
 *   3. Clickable "Generate Fishing Briefing" button + slide-out drawer with
 *      layer toggles, break/eddy summary chips, and Focus Map zoom.
 * ========================================================================== */
(function (global) {
  'use strict';

  var ZINDEX_COLOR_BREAKS = 61;
  var ZINDEX_FRONTS = 62;
  var ZINDEX_TEMP_BREAKS = 63;
  var ZINDEX_WEEDLINES = 64;
  var STYLE_TIERS = {
    High: { color: '#00f5ff', width: 3.2 },
    Medium: { color: '#22d3ee', width: 2.1 },
    Low: { color: 'rgba(103, 232, 249, 0.72)', width: 1.5 },
  };
  var STYLE_WEEDLINE = {
    'Confirmed Weedline': { color: '#facc15', width: 3.4 },
    'Likely Weedline': { color: '#a3e635', width: 2.4 },
  };

  // =========================================================================
  // PURE HELPERS (DOM-free, unit-testable in Node)
  // =========================================================================

  // Liang-Barsky clip test: does segment (ax,ay)-(bx,by) touch the box?
  function segmentHitsBox(ax, ay, bx, by, x0, y0, x1, y1) {
    var t0 = 0, t1 = 1, dx = bx - ax, dy = by - ay;
    var p = [-dx, dx, -dy, dy], q = [ax - x0, x1 - ax, ay - y0, y1 - ay];
    for (var k = 0; k < 4; k++) {
      if (p[k] === 0) {
        if (q[k] < 0) return false;
      } else {
        var r = q[k] / p[k];
        if (p[k] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
      }
    }
    return true;
  }

  // Keeps any line that touches the box, including long lines that cross the
  // view with no vertex inside it (common when zoomed in).
  function filterByBbox(fronts, bbox) {
    if (!Array.isArray(fronts)) return [];
    if (!Array.isArray(bbox) || bbox.length !== 4) return fronts.slice();
    var x0 = bbox[0], y0 = bbox[1], x1 = bbox[2], y1 = bbox[3];
    return fronts.filter(function (f) {
      var pts = f.coords || [];
      if (pts.length === 1) {
        return pts[0][0] >= x0 && pts[0][0] <= x1 && pts[0][1] >= y0 && pts[0][1] <= y1;
      }
      for (var i = 0; i + 1 < pts.length; i++) {
        if (segmentHitsBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], x0, y0, x1, y1)) return true;
      }
      return false;
    });
  }

  // Hours since the backend generated the payload (null if unknown).
  function briefingAgeHours(payload, nowMs) {
    var t = payload && Date.parse(payload.generated_utc);
    if (!t || isNaN(t)) return null;
    return ((nowMs == null ? Date.now() : nowMs) - t) / 3600000;
  }

  function haversineNm(lon1, lat1, lon2, lat2) {
    var rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad;
    var dLon = (lon2 - lon1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function rankTargets(fronts, opts) {
    opts = opts || {};
    var passId = opts.passId || 'all';
    var boatPos = opts.boatPos || null; // { lon, lat }
    var maxRadiusNm = opts.maxRadiusNm || null;
    var list = fronts.filter(function (f) {
      if (passId !== 'all' && String(f.pass_id) !== String(passId)) return false;
      if (boatPos && maxRadiusNm) {
        return haversineNm(boatPos.lon, boatPos.lat, f.mid[0], f.mid[1]) <= maxRadiusNm;
      }
      return true;
    });
    return list.slice().sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (boatPos) {
        var da = haversineNm(boatPos.lon, boatPos.lat, a.mid[0], a.mid[1]);
        var db = haversineNm(boatPos.lon, boatPos.lat, b.mid[0], b.mid[1]);
        if (Math.abs(da - db) > 2) return da - db;
      }
      return (b.len_nm || 0) - (a.len_nm || 0);
    });
  }

  function synthesizeBriefing(payload, opts) {
    opts = opts || {};
    var scope = opts.scope || 'view'; // 'view' | 'boat' | 'region'
    if (scope === 'boat' && !opts.boatPos) scope = 'region'; // never label region-wide results as "near boat"
    var scoped = scope === 'view'
      ? filterByBbox(payload.fronts || [], opts.viewBbox)
      : (payload.fronts || []).slice();

    var ranked = rankTargets(scoped, {
      passId: opts.passId || 'all',
      boatPos: opts.boatPos || null,
      maxRadiusNm: scope === 'boat' ? 40 : null,
    });

    var hi = 0, med = 0, low = 0, clouded = 0;
    for (var i = 0; i < ranked.length; i++) {
      var f = ranked[i];
      if (f.score >= 70) hi++;
      else if (f.score >= 45) med++;
      else low++;
      if (f.score_breakdown && f.score_breakdown.live_color && f.score_breakdown.live_color.chl_clouded) {
        clouded++;
      }
    }

    var scopedWeedlines = scope === 'view'
      ? filterByBbox(payload.weedlines || [], opts.viewBbox)
      : (payload.weedlines || []).slice();
    if (scope === 'boat' && opts.boatPos) {
      scopedWeedlines = scopedWeedlines.filter(function (w) {
        return haversineNm(opts.boatPos.lon, opts.boatPos.lat, w.mid[0], w.mid[1]) <= 40;
      });
    }
    var nWlConf = 0;
    for (var wi = 0; wi < scopedWeedlines.length; wi++) {
      if (scopedWeedlines[wi].tier === 'Confirmed Weedline') nWlConf++;
    }

    function filterPointsOrLines(items) {
      var list = Array.isArray(items) ? items : [];
      if (scope === 'view') return filterByBbox(list, opts.viewBbox);
      if (scope === 'boat' && opts.boatPos) {
        return list.filter(function (it) {
          var pt = it.mid || it.center;
          return pt && haversineNm(opts.boatPos.lon, opts.boatPos.lat, pt[0], pt[1]) <= 40;
        });
      }
      return list.slice();
    }

    var scopedTempBreaks = filterPointsOrLines(payload.temp_breaks);
    var nTbLive = 0;
    for (var ti = 0; ti < scopedTempBreaks.length; ti++) {
      if (scopedTempBreaks[ti].source_kind === 'live_nowsst') nTbLive++;
    }
    var nTbBasin = scopedTempBreaks.length - nTbLive;
    var scopedColorBreaks = filterPointsOrLines(payload.color_breaks);

    var scopedEddies = (payload.eddies || []).filter(function (e) {
      if (!e.center) return false;
      if (scope === 'view' && Array.isArray(opts.viewBbox) && opts.viewBbox.length === 4) {
        var b = opts.viewBbox;
        return e.center[0] >= b[0] && e.center[0] <= b[2] && e.center[1] >= b[1] && e.center[1] <= b[3];
      }
      if (scope === 'boat' && opts.boatPos) {
        return haversineNm(opts.boatPos.lon, opts.boatPos.lat, e.center[0], e.center[1]) <= 40;
      }
      return true;
    });

    var scopeLabel = scope === 'boat' ? 'within 40 nm of boat' : (scope === 'view' ? 'in current map view' : 'across full region');
    var headline = ranked.length
      ? hi + ' High-confidence and ' + med + ' Medium-confidence seams ' + scopeLabel + ' (' + ranked.length + ' surface seams, ' +
        scopedTempBreaks.length + ' temp breaks, ' + scopedColorBreaks.length + ' color breaks' +
        (scopedWeedlines.length ? ', ' + scopedWeedlines.length + ' weedlines' : '') + ').'
      : (scopedWeedlines.length
          ? scopedWeedlines.length + ' floating weedlines detected ' + scopeLabel + ' (' + nWlConf + ' confirmed).'
          : [scopedEddies.length+(scopedEddies.length===1?' eddy':' eddies'),scopedTempBreaks.length+' temperature break'+(scopedTempBreaks.length===1?'':'s'),scopedColorBreaks.length+' color break'+(scopedColorBreaks.length===1?'':'s')].join(' · ')+' '+scopeLabel+'. Tap a line or center for details.');
    var cloudNotice = clouded > 0
      ? 'Clouds blocked live ocean color on ' + clouded + ' edges here — radar still maps surface boundaries; verify temp & color on site.'
      : null;
    var sstNotice = (payload.summary && payload.summary.sst_notice) || null;
    var ageH = briefingAgeHours(payload, opts.nowMs);
    var staleNotice = (ageH != null && ageH > (opts.staleAfterHours || 6))
      ? 'This briefing was generated ' + Math.round(ageH) + ' h ago (' + (payload.generated_est || 'unknown time') +
        ') — conditions may have changed.'
      : null;
    var weedlineNotice = (payload.summary && payload.summary.weedline_notice) || null;

    return {
      headline: headline,
      scope: scope,
      staleNotice: staleNotice,
      cloudNotice: cloudNotice,
      sstNotice: sstNotice,
      weedlineNotice: weedlineNotice,
      counts: {
        total: ranked.length,
        high: hi,
        medium: med,
        low: low,
        clouded: clouded,
        weedlines: scopedWeedlines.length,
        confirmedWeedlines: nWlConf,
        tempBreaks: scopedTempBreaks.length,
        liveTempBreaks: nTbLive,
        basinTempBreaks: nTbBasin,
        colorBreaks: scopedColorBreaks.length,
      },
      targets: ranked.slice(0, opts.limit || 8),
      weedlines: scopedWeedlines.slice(0, 6),
      tempBreaks: scopedTempBreaks,
      colorBreaks: scopedColorBreaks,
      eddies: scopedEddies,
      dataFreshness: payload.data_freshness || {},
    };
  }

  // Fishing-only hover text (3 lines). Returns null for anything not fishing-relevant.
  function tooltipLines(kind, obj) {
    if(kind==='eddy')return [obj.eddy_id+' · '+obj.polarity,obj.sst_f+' °F · '+obj.speed_kt+' kt','Tap for details'];
    if (!obj) return null;
    if (kind === 'front') {
      var sb = obj.score_breakdown || {};
      var parts = [obj.len_nm + ' nm'];
      if (obj.temp_break_f_5nm != null && obj.temp_break_f_5nm >= 1.5) parts.push(obj.temp_break_f_5nm.toFixed(1) + '°F break');
      if (sb.convergence && sb.convergence.pts >= 18) parts.push(sb.convergence.pts >= 25 ? 'Prime Bait Belt' : 'Good Bait Belt');
      if (obj.depth_ft != null) parts.push(Number(obj.depth_ft).toLocaleString() + ' ft');
      parts.push(obj.pass_est);
      return [obj.title + ' · Confidence: ' + obj.score + '/100 (' + obj.tier + ')', parts.join(' · '), 'Click for score breakdown'];
    }
    if (kind === 'temp') {
      var live = obj.source_kind === 'live_nowsst';
      var rng = (obj.cold_f != null && obj.warm_f != null) ? Math.round(obj.cold_f) + '°F → ' + Math.round(obj.warm_f) + '°F · ' : '';
      return [(live ? 'Live Temp Break' : 'Basin SST Break') + ' · ' + obj.peak_break_f.toFixed(1) + '°F / 5 nm',
        rng + obj.len_nm + ' nm', 'Click for details'];
    }
    if (kind === 'color') {
      var jump = (obj.low_chl != null && obj.high_chl != null) ? obj.low_chl.toFixed(2) + ' → ' + obj.high_chl.toFixed(2) + ' mg/m³ · ' : '';
      return [obj.color_label, jump + obj.len_nm + ' nm', 'Click for details'];
    }
    if (kind === 'weed') {
      return [obj.tier + ' · ' + obj.len_nm + ' nm', obj.scan_est + (obj.sar_matched ? ' · Matched to surface seam' : ''), 'Click for details'];
    }
    return null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatBreakdownHtml(f) {
    var sb = f.score_breakdown || {};
    var rows = [
      ['Surface signal', sb.sar],
      ['Convergence', sb.convergence],
      ['Water Temp', sb.water_temp],
      ['Live Color', sb.live_color],
      ['Bottom', sb.bottom],
      ['Weedline', sb.weedline],
    ];
    var html = '<table class="fe-bd-table">';
    for (var i = 0; i < rows.length; i++) {
      var lbl = rows[i][0], obj = rows[i][1] || { pts: 0, max: 0, note: '' };
      var cls = obj.pts > 0 ? 'fe-pts-pos' : 'fe-pts-zero';
      html += '<tr><td class="fe-bd-lbl">' + esc(lbl) + '</td>' +
        '<td class="' + cls + '">+' + obj.pts + '/' + obj.max + '</td>' +
        '<td class="fe-bd-note">' + esc((obj.note || '').replace(/SAR/g,'surface radar')) + '</td></tr>';
    }
    html += '</table>';
    if (f.play_tip) html += '<div class="fe-play-tip"><b>Play:</b> ' + esc(f.play_tip) + '</div>';
    return html;
  }

  // =========================================================================
  // OPENLAYERS & UI CONTROLLER (runs inside fishedge-site browser environment)
  // =========================================================================

  function init(config) {
    config = config || {};
    var ol = global.ol;
    var map = config.map;
    if (!ol || !map) return null;

    var region = config.region || (global.REGION_ID === 'usec_south' ? 'usec_south' : 'usec_md');
    var dataUrl = config.dataUrl || ('/dashboard/data/' + region + '/briefing/briefing-latest.json');
    var archive = region === "usec_md" && new URLSearchParams(location.search).get("edges") === "example", alive = true, controls, timer, serial = 0;
    if (archive) dataUrl = '/dashboard/briefing-example.json';
    var payloadCache = null;
    var fetchedAtMs = 0;
    var REFRESH_MS = (config.refreshMinutes || 15) * 60000;
    var activePassId = 'all';
    var showColorBreaks = true;
    var showTempBreaks = true;
    var showWeedlines = true;
    var showFronts = true;
    var layerPanel = null, controlsSync;
    var countsListener = (typeof config.onCounts === 'function') ? config.onCounts : null;

    var cbSource = new ol.source.Vector();
    var cbLayer = new ol.layer.Vector({
      source: cbSource,
      zIndex: ZINDEX_COLOR_BREAKS,
      style: new ol.style.Style({
        stroke: new ol.style.Stroke({ color: '#059669', width: 2.4, lineCap: 'round' }),
      }),
    });
    cbLayer.set('briefingLayerKind', 'color');
    map.addLayer(cbLayer);

    var source = new ol.source.Vector();
    var layer = new ol.layer.Vector({
      source: source,
      zIndex: ZINDEX_FRONTS,
      style: function (feat) {
        var f = feat.get('briefingFront');
        if (!f) return null;
        var st = f.score >= 70 ? STYLE_TIERS.High : (f.score >= 45 ? STYLE_TIERS.Medium : STYLE_TIERS.Low);
        var cld = f.score_breakdown && f.score_breakdown.live_color && f.score_breakdown.live_color.chl_clouded;
        return new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: st.color,
            width: st.width,
            lineDash: cld && f.score < 45 ? [6, 4] : undefined,
          }),
        });
      },
    });
    layer.set('briefingLayerKind', 'sar');
    map.addLayer(layer);

    var tbSource = new ol.source.Vector();
    var tbLayer = new ol.layer.Vector({
      source: tbSource,
      zIndex: ZINDEX_TEMP_BREAKS,
      style: function (feat) {
        var b = feat.get('briefingTempBreak');
        if (!b) return null;
        if (b.source_kind === 'live_nowsst') {
          var isStrong = b.peak_break_f >= 3.0;
          return new ol.style.Style({
            stroke: new ol.style.Stroke({
              color: isStrong ? '#ef4444' : '#f97316',
              width: isStrong ? 3.0 : 2.2,
              lineCap: 'round',
            }),
          });
        }
        return new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: '#fb7185',
            width: 2.0,
            lineDash: [6, 4],
            lineCap: 'round',
          }),
        });
      },
    });
    tbLayer.set('briefingLayerKind', 'temp');
    map.addLayer(tbLayer);

    var wlSource = new ol.source.Vector();
    var wlLayer = new ol.layer.Vector({
      source: wlSource,
      zIndex: ZINDEX_WEEDLINES,
      style: function (feat) {
        var w = feat.get('briefingWeedline');
        if (!w) return null;
        var st = STYLE_WEEDLINE[w.tier] || STYLE_WEEDLINE['Likely Weedline'];
        return new ol.style.Style({
          stroke: new ol.style.Stroke({
            color: st.color,
            width: st.width,
            lineCap: 'round',
          }),
        });
      },
    });
    wlLayer.set('briefingLayerKind', 'weed');
    map.addLayer(wlLayer);

    function outlined(color,width,dash) {
      return ['#091c32',color].map((c,i)=>new ol.style.Style({stroke:new ol.style.Stroke({
        color:c,width:width+(i?0:2.4),lineCap:'round',lineJoin:'round',lineDash:dash
      })}));
    }
    tbLayer.setStyle(f=>outlined(f.get('briefingTempBreak').peak_break_f>=3?'#ff462e':'#ff9827',4));
    cbLayer.setStyle(outlined('#1ced91',3.4));
    const isBait=f=>/bait seam/i.test(f.title||'');
    function extra(kind,z,style){
      const l=new ol.layer.Vector({source:new ol.source.Vector(),zIndex:z,style});
      l.set('briefingLayerKind',kind);map.addLayer(l);return l;
    }
    const bait=extra('bait',65,outlined('#ffd23f',3.6));
    const eddy=extra('eddy',66,f=>{
      const e=f.get('briefingEddy');
      if(f.get('trackedContour'))return outlined(e.polarity==='Warm Eddy'?'#fa7979':'#60a5fa',3);
      return new ol.style.Style({
        image:new ol.style.Circle({radius:6,fill:new ol.style.Fill({color:e.polarity==='Warm Eddy'?'#f87171':'#60a5fa'}),stroke:new ol.style.Stroke({color:'#102238',width:2})}),
        text:new ol.style.Text({text:e.eddy_id+' · '+e.polarity,offsetY:-16,font:'bold 12px sans-serif',fill:new ol.style.Fill({color:'#fff'}),stroke:new ol.style.Stroke({color:'#081a34',width:4})})
      });
    });
    function renderEddies(){
      eddy.getSource().clear();
      (payloadCache.eddies||[]).forEach(e=>{
        const geom=new ol.geom.Point(e.center).transform('EPSG:4326',map.getView().getProjection());
        eddy.getSource().addFeature(new ol.Feature({geometry:geom,briefingEddy:e}));
        if(e.contour?.length>=3){
          const line=new ol.geom.LineString(e.contour).transform('EPSG:4326',map.getView().getProjection());
          eddy.getSource().addFeature(new ol.Feature({geometry:line,briefingEddy:e,trackedContour:true}));
        }
      });
    }

    function renderColorBreaks() {
      cbSource.clear();
      cbLayer.setVisible(showColorBreaks);
      if (!payloadCache || !Array.isArray(payloadCache.color_breaks)) return;
      payloadCache.color_breaks.forEach(function (c) {
        var geom = new ol.geom.LineString(c.coords).transform('EPSG:4326', map.getView().getProjection());
        var feat = new ol.Feature({ geometry: geom });
        feat.set('briefingColorBreak', c);
        cbSource.addFeature(feat);
      });
    }

    function renderTempBreaks() {
      tbSource.clear();
      tbLayer.setVisible(showTempBreaks);
      if (!payloadCache || !Array.isArray(payloadCache.temp_breaks)) return;
      payloadCache.temp_breaks.forEach(function (b) {
        var geom = new ol.geom.LineString(b.coords).transform('EPSG:4326', map.getView().getProjection());
        var feat = new ol.Feature({ geometry: geom });
        feat.set('briefingTempBreak', b);
        tbSource.addFeature(feat);
      });
    }

    function renderWeedlines() {
      wlSource.clear();
      wlLayer.setVisible(showWeedlines);
      if (!payloadCache || !Array.isArray(payloadCache.weedlines)) return;
      payloadCache.weedlines.forEach(function (w) {
        var geom = new ol.geom.LineString(w.coords).transform('EPSG:4326', map.getView().getProjection());
        var feat = new ol.Feature({ geometry: geom });
        feat.set('briefingWeedline', w);
        wlSource.addFeature(feat);
      });
    }

    function renderFronts(passId) {
      activePassId = passId || 'all';
      source.clear(); bait.getSource().clear();
      layer.setVisible(showFronts);
      if (!payloadCache || !Array.isArray(payloadCache.fronts)) return;
      payloadCache.fronts.forEach(function (f) {
        if (activePassId !== 'all' && String(f.pass_id) !== String(activePassId)) return;
        var geom = new ol.geom.LineString(f.coords).transform('EPSG:4326', map.getView().getProjection());
        var feat = new ol.Feature({ geometry: geom });
        feat.set('briefingFront', f);
        (isBait(f)?bait.getSource():source).addFeature(feat);
      });
    }

    // Per-layer counts for the product panel. Each edge type is a separate
    // map layer, so the panel reports each one on its own.
    function layerCounts() {
      var p = payloadCache || {};
      var tb = Array.isArray(p.temp_breaks) ? p.temp_breaks : [];
      var live = 0;
      for (var i = 0; i < tb.length; i++) if (tb[i].source_kind === 'live_nowsst') live++;
      var sstMeta = (p.data_freshness && p.data_freshness.sst) || {};
      return {
        sar: Array.isArray(p.fronts) ? p.fronts.length : 0,
        temp: tb.length,
        tempLive: live,
        tempBasin: tb.length - live,
        color: Array.isArray(p.color_breaks) ? p.color_breaks.length : 0,
        weed: Array.isArray(p.weedlines) ? p.weedlines.length : 0,
        generated: p.generated_est || null,
        sarAvailable: !!(p.data_freshness && p.data_freshness.sar &&
                         p.data_freshness.sar.status !== 'unavailable'),
        chlAvailable: !!(p.data_freshness && p.data_freshness.chl_nowchl &&
                         p.data_freshness.chl_nowchl.status !== 'unavailable'),
        sstCoveragePct: (typeof sstMeta.coverage_pct === 'number') ? sstMeta.coverage_pct : null,
        sstTimestamp: sstMeta.timestamp_est || null,
      };
    }

    function notifyCounts() {
      var c = layerCounts();
      if (layerPanel) {
        var setText = function (key, value) {
          var el = layerPanel.querySelector('[data-count="' + key + '"]');
          if (el) el.textContent = value;
        };
        setText('sar', source.getFeatures().length);
        for(const [kind,l] of [['bait',bait],['eddy',eddy]]){
          const n=kind==='eddy'?payloadCache.eddies.length:l.getSource().getFeatures().length;
          setText(kind,n);
          const box=layerPanel.querySelector('[data-layer="'+kind+'"]');
          box.disabled=!n;box.checked=n>0 && box.dataset.userOff!=='yes';l.setVisible(box.checked);
        }
        setText('temp', c.temp);
        setText('color', c.color);
        setText('weed', c.weed);
        const weedBox=layerPanel.querySelector('[data-layer=weed]');
        weedBox.disabled=!c.weed;weedBox.checked=!!c.weed && weedBox.dataset.userOff!=='yes';showWeedlines=weedBox.checked;
        if(!c.weed && payloadCache.data_freshness.weedlines_v5?.status==='unavailable')setText('weed','Unavailable');
        if(!c.sarAvailable){setText('sar','Unavailable');if(!bait.getSource().getFeatures().length)setText('bait','Unavailable');}
        var note = layerPanel.querySelector('[data-note]');
        if (note) {
          var bits = [];
          if (archive) bits.push('Historical example · not current');
          else bits.push('Newest available per layer · 7-day limit');
          Object.entries(payloadCache.edge_times||{}).forEach(([kind,ts])=>{
            const el=layerPanel.querySelector('[data-count="'+kind+'"]');
            if(kind==='eddy' && el && Number(el.textContent)>0){el.textContent+=' · tracked through '+ts.slice(0,10)+' UTC';return;}
            if(el&&Number(el.textContent)>0)el.textContent+=' · '+new Date(ts).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET';
          });
          if (!c.sarAvailable) bits.push('No surface or bait seam feed'); if(!payloadCache.eddies.length) bits.push('No regional eddy data');
          // A layer with no edges because its source barely covered the water
          // is a different fact from a layer with no edges because there were
          // none. Say which one it is.
          if (!archive && c.temp === 0 && c.sstCoveragePct != null && c.sstCoveragePct < 25) {
            bits.push('SST grid only ' + Math.round(c.sstCoveragePct) + '% covered \u2014 no temp edges this cycle');
          } else if (c.color === 0 && c.chlAvailable) {
            bits.push('No color edges found in the clear-sky part of the last hour');
          }
          note.textContent = bits.join(' \u00b7 ');
        }
        if (c.sarAvailable && layerPanel.querySelector('[data-layer=sar]').disabled) {showFronts=true;layerPanel.querySelector('[data-layer=sar]').checked=true;}
        layerPanel.querySelector('[data-layer=sar]').disabled=!c.sarAvailable;
        if (!c.sarAvailable) {
          var sarBox = layerPanel.querySelector('input[data-layer="sar"]');
          if (sarBox && sarBox.checked) {
            sarBox.checked = false;
            showFronts = false;
            applyVisibility();
          }
        }
      }
      if (!countsListener) return;
      try { countsListener(c); } catch (_) {}
    }

    function ensureData(force) {
      if (payloadCache && !force && (Date.now() - fetchedAtMs) < REFRESH_MS) return Promise.resolve(payloadCache);
      var sep = dataUrl.indexOf('?') >= 0 ? '&' : '?';
      return fetch(dataUrl + sep + 't=' + Math.floor(Date.now() / REFRESH_MS), { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('Briefing HTTP ' + r.status);
        return r.json();
      }).then(function (json) {
        if (!alive || json.schema_version !== '1.3.0' || json.region !== region ||
            !Array.isArray(json.fronts) || !Number.isFinite(Date.parse(json.generated_utc))) throw Error('Invalid regional briefing');
        if (!layerPanel.classList.contains('fe-bl-visible')) throw Error('Closed');
        if(!archive){
          const recent=ts=>{const age=Date.now()-Date.parse(ts);return age>=0&&age<=604800000;};
          const times=json.edge_times||{}, imgs=json.source_images||{};
          for(const [k,field] of Object.entries({temp:'temp_breaks',color:'color_breaks',weed:'weedlines',eddy:'eddies'})){
            if(!recent(times[k]||imgs[k]?.timestamp))json[field]=[];
            if(imgs[k]&&!recent(imgs[k].timestamp))delete imgs[k];
          }
          json.fronts=json.fronts.filter(f=>recent(times[isBait(f)?'bait':'sar']));
        }
        json.bbox=config.bounds || json.bbox;
        ['fronts','color_breaks','temp_breaks','weedlines'].forEach(k=>json[k]=filterByBbox(json[k],json.bbox));
        const [w,s,e,n]=json.bbox;
        json.eddies=(json.eddies||[]).filter(d=>d.center&&d.center[0]>=w&&d.center[0]<=e&&d.center[1]>=s&&d.center[1]<=n);
        payloadCache = json;
        renderEddies();
        controlsSync(json);
        fetchedAtMs = Date.now();
        renderColorBreaks();
        renderFronts(activePassId);
        renderTempBreaks();
        renderWeedlines();
        notifyCounts();
        return json;
      });
    }

    function applyVisibility() {
      for(const l of [bait,eddy]) l.setVisible(layerPanel.querySelector('[data-layer="'+l.get('briefingLayerKind')+'"]').checked);
      layer.setVisible(showFronts);
      cbLayer.setVisible(showColorBreaks);
      tbLayer.setVisible(showTempBreaks);
      wlLayer.setVisible(showWeedlines);
    }

    function getMapBbox4326() {
      var ext = map.getView().calculateExtent(map.getSize());
      return ol.proj.transformExtent(ext, map.getView().getProjection(), 'EPSG:4326');
    }

    function getBoatPos() {
      try {
        var raw = localStorage.getItem('fishedge_locate_last_position');
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        if (parsed && Number.isFinite(parsed.lon) && Number.isFinite(parsed.lat) &&
            Math.abs(Date.now() - parsed.timestamp) < 900000) return parsed;
      } catch (_) {}
      return null;
    }

    function mountUi() {

      var drawer = document.createElement('aside');
      var banner = document.createElement('button');
      banner.id='fe-edge-banner';
      banner.hidden=true;
      function stow(folded) {
        drawer.classList.toggle('stowed',folded);
        banner.setAttribute('aria-expanded', String(!folded));
        banner.textContent=(archive?'DEMO · ':'')+'Fishing Briefing '+(folded?'▸':'▾');
      }
      banner.onclick=function(){
        if(drawer.style.display!=='block') open(true);
        else stow(!drawer.classList.contains('stowed'));
      };
      document.body.appendChild(banner);
      stow(true);
      drawer.id = 'fe-briefing-drawer';
      drawer.setAttribute('aria-label', 'Fishing Briefing');
      document.body.appendChild(drawer);

      // Use the existing dashboard menu.
      // The briefing is a map product: the text briefing is secondary.
      layerPanel = document.createElement('div');
      layerPanel.id = 'fe-briefing-layers';
      layerPanel.setAttribute('aria-label', 'Briefing layers');
      layerPanel.innerHTML =
        '<div class="fe-bl-title">' + (archive ? '<strong style="color:#ffca65">DEMO · DEC 2026 · NOT LIVE</strong>' : 'LATEST EDGES · PAST 7 DAYS') + '</div>' +
        (region === 'usec_md' ? '<a class="fe-bl-text-btn" href="?region=usec_md&amp;var=combined&amp;edges=' + (archive ? 'latest">View latest observations' : 'example">Explore example edge map') + '</a>' : '') +
        '<button class="fe-bl-text-btn" data-fit>Reset regional view</button>' +
        ['bait','eddy'].map((k,i)=>'<label class="fe-bl-row"><input type="checkbox" data-layer="'+k+'" checked><span class="fe-bl-box"></span><span class="fe-bl-dot" style="background:'+(i?'#a695ff':'#ffd23f')+'"></span><span class="fe-bl-name">'+(i?'Eddies':'Possible Bait Seams')+'</span><span class="fe-bl-count" data-count="'+k+'">0</span></label>').join('') +
        '<label class="fe-bl-row"><input type="checkbox" data-layer="sar"  checked><span class="fe-bl-box"></span>' +
          '<span class="fe-bl-dot fe-bl-sar"></span><span class="fe-bl-name">Surface Seams</span><span class="fe-bl-count" data-count="sar">0</span></label>' +
        '<label class="fe-bl-row"><input type="checkbox" data-layer="temp" checked><span class="fe-bl-box"></span>' +
          '<span class="fe-bl-dot fe-bl-temp"></span><span class="fe-bl-name">Temperature Breaks</span><span class="fe-bl-count" data-count="temp">0</span></label>' +
        '<label class="fe-bl-row"><input type="checkbox" data-layer="color" checked><span class="fe-bl-box"></span>' +
          '<span class="fe-bl-dot fe-bl-color"></span><span class="fe-bl-name">Color Breaks</span><span class="fe-bl-count" data-count="color">0</span></label>' +
        '<label class="fe-bl-row"><input type="checkbox" data-layer="weed" checked><span class="fe-bl-box"></span>' +
          '<span class="fe-bl-dot fe-bl-weed"></span><span class="fe-bl-name">Weedlines</span><span class="fe-bl-count" data-count="weed">0</span></label>' +
        '<div class="fe-bl-legend">' +
          '<div><span class="fe-bl-swatch" style="border-top-color:#00f5ff"></span>Surface seam</div>' +
          '<div style="color:#ffd23f">━ Possible bait seam</div><div>Eddy centers & contours · <span style="color:#f87171">warm</span> / <span style="color:#60a5fa">cold</span></div>' +
          '<div><span class="fe-bl-swatch" style="border-top-color:#ff462e"></span>Temperature break</div>' +
          '<div><span class="fe-bl-swatch" style="border-top-color:#1ced91"></span>Chlorophyll color edge</div>' +
          '<div><span class="fe-bl-swatch" style="border-top-color:#facc15"></span>Floating weedline</div>' +
        '</div>' +
        '<div class="fe-bl-note" data-note=""></div>' +
        '<button type="button" class="fe-bl-text-btn" data-action="text">Open briefing text</button>';
      document.getElementById('combined-layers-section').after(layerPanel);
      var bounds = config.bounds || (region==='usec_md'?[-76.5,35.5,-71.5,40.5]:[-81,31,-73,36]);
      var chartExtent=ol.proj.transformExtent(bounds,'EPSG:4326',map.getView().getProjection());
      [layer,tbLayer,cbLayer,wlLayer,bait,eddy].forEach(l=>l.setExtent(chartExtent));
      function fitEdges(){
        map.getView().fit(chartExtent,{size:map.getSize(),duration:0});
      }
      layerPanel.querySelector('[data-fit]').onclick=function(){config.closeMenu();fitEdges();};
      var imagery={};
      const legends={
        eddy:['Sea-level anomaly','−50 cm → 0 → +50 cm','#123884,#e8f3fa,#af2536'],
        temp:['Temperature','40°F → 85°F','#23217d,#1e8bce,#3acbc1,#ffd244,#b4202a'],
        color:['Chlorophyll','0.01 → 10 mg/m³ · log','#16125a,#145fb2,#1ab588,#e6de40,#a9461b'],
        weed:['Floating algae','Floating algae index','#175942,#ffd545']
      };
      Object.entries(legends).forEach(([kind,[name,scale,colors]])=>{
        const row=document.createElement('div');
        row.className='fe-image-row';
        row.innerHTML='<label><input disabled type="checkbox"> '+name+' image</label><small></small><div hidden><div style="height:6px;background:linear-gradient(90deg,'+colors+')"></div>'+scale+'</div>';
        layerPanel.querySelector('[data-layer="'+kind+'"]').closest('label').after(row);
        const raster=new ol.layer.Image({visible:false,zIndex:7,extent:chartExtent,opacity:0.84});
        raster.set('briefingImage',kind);
        map.addLayer(raster);
        const input=row.querySelector('input');
        imagery[kind]={input,raster,row};
        input.onchange=()=> {
          Object.values(imagery).forEach(v=>{
            if(v.input!==input)v.input.checked=false;
            v.raster.setVisible(v.input.checked);
            v.row.lastElementChild.hidden=!v.input.checked;
          });
        };
      });
      controlsSync=function(data){
        Object.entries(imagery).forEach(([kind,{input,raster,row}])=>{
          const img=data.source_images?.[kind];
          input.disabled=!img;
          row.querySelector('small').textContent=img&&kind==='eddy'?img.timestamp.slice(0,10)+' UTC':img?new Date(img.timestamp).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET':(archive?'No source grid in demo':'No source grid this cycle');
          raster.setSource(img?new ol.source.ImageStatic({projection:'EPSG:4326',imageExtent:img.bbox,url:'data:image/png;base64,'+img.png}):null);
          if(!img)input.checked=false;
          raster.setVisible(input.checked);
          row.lastElementChild.hidden=!input.checked;
        });
      };
      layerPanel.querySelectorAll('input[data-layer]').forEach(function (box) {
        box.addEventListener('change', function () {
          box.dataset.userOff=box.checked?'no':'yes';
          setLayerVisible(box.getAttribute('data-layer'), box.checked);
        });
      });
      layerPanel.querySelector('[data-action="text"]').addEventListener('click', function () {
        config.closeMenu(); open(true);
      });

      var scope = 'view';
      function drawDrawer() {
        const request = ++serial;
        ensureData().then(function (data) {
          if (!alive || request !== serial) return;
          applyVisibility();
          var boatPos = getBoatPos();
          var rep = synthesizeBriefing(data, {
            scope: scope,
            passId: activePassId,
            viewBbox: getMapBbox4326(),
            boatPos: boatPos,
            limit: 8,
          });
          var passOpts = '<option value="all">All Recent Passes</option>' +
            (data.passes || []).map(function (p) {
              return '<option value="' + esc(p.id) + '"' + (String(activePassId) === String(p.id) ? ' selected' : '') + '>' + esc(p.est_label) + '</option>';
            }).join('');

          var cards = rep.targets.map(function (f, i) {
            var bg = f.score >= 70 ? '#0f766e' : (f.score >= 45 ? '#b45309' : '#475569');
            var brk = f.temp_break_f_5nm ? (' · ' + f.temp_break_f_5nm.toFixed(1) + '°F break') : '';
            var eddyStr = f.near_eddy ? (' · near ' + f.near_eddy) : '';
            return '<div class="fe-card">' +
              '<div style="display:flex;justify-content:space-between;align-items:center">' +
                '<b>T' + (i + 1) + ' · ' + esc(f.title) + '</b>' +
                '<span class="fe-badge" style="background:' + bg + ';color:#fff">' + f.score + '/100 · ' + esc(f.tier) + '</span>' +
              '</div>' +
              '<div style="color:#94a3b8;font-size:12px;margin:4px 0">' +
                f.len_nm + ' nm' + esc(brk) + ' · ' + f.depth_ft.toLocaleString() + ' ft · ' + f.wind_kt + ' kt ' + esc(f.wind_from) + esc(eddyStr) + '<br>' +
                esc(f.pass_est) + ' · ' + esc(f.weedline_drift) +
              '</div>' +
              '<div style="display:flex;gap:8px;margin-top:6px">' +
                '<button type="button" class="fe-focus" data-lon="' + f.mid[0] + '" data-lat="' + f.mid[1] + '">Focus Map</button>' +
                '<details style="flex:1"><summary style="cursor:pointer;color:#38bdf8">Why this score?</summary>' + formatBreakdownHtml(f) + '</details>' +
              '</div></div>';
          }).join('');

          var wlCards = (showWeedlines && rep.weedlines.length)
            ? '<div style="margin-top:10px;font-weight:700;color:#facc15;font-size:12.5px">Floating Weedlines (' + rep.counts.weedlines + ')</div>' +
              rep.weedlines.map(function (w, i) {
                var wBg = w.tier === 'Confirmed Weedline' ? '#a16207' : '#3f6212';
                var coverTxt = w.mean_fc >= 0.15 ? 'Dense mat' : (w.mean_fc >= 0.05 ? 'Moderate line' : 'Scattered weed');
                var matchTxt = w.sar_matched ? ' · Matched to surface seam' : '';
                return '<div class="fe-card" style="border-color:#854d0e">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center">' +
                    '<b>W' + (i + 1) + ' · ' + esc(w.tier) + '</b>' +
                    '<span class="fe-badge" style="background:' + wBg + ';color:#fef9c3">' + w.len_nm + ' nm</span>' +
                  '</div>' +
                  '<div style="color:#94a3b8;font-size:12px;margin:4px 0">' +
                    coverTxt + matchTxt + ' · ' + esc(w.scan_est) + (w.near_eddy ? ' · near ' + esc(w.near_eddy) : '') +
                  '</div>' +
                  '<div style="font-size:12px;color:#cbd5e1">' + esc(w.play_tip) + '</div>' +
                  '<button type="button" class="fe-focus" style="margin-top:5px" data-lon="' + w.mid[0] + '" data-lat="' + w.mid[1] + '">Focus Map</button>' +
                '</div>';
              }).join('')
            : '';

          var breakChips =
            '<div style="margin:4px 0 6px 0">' +
              '<span class="fe-chip" style="border-color:#00f5ff;color:#67e8f9">Surface Seams: ' + (data.data_freshness.sar.status==='unavailable'?'Unavailable':rep.counts.total) + '</span>' +
              '<span class="fe-chip" style="border-color:#ef4444;color:#fca5a5">Temp Breaks: ' + rep.counts.tempBreaks + '</span>' +
              '<span class="fe-chip" style="border-color:#10b981;color:#6ee7b7">Color Breaks: ' + rep.counts.colorBreaks + '</span>' +
              '<span class="fe-chip" style="border-color:#facc15;color:#fef08a">Weedlines: ' + (data.data_freshness.weedlines_v5.status==='unavailable'?'Unavailable':rep.counts.weedlines) + '</span>' +
            '</div>';

          var eddyChips = rep.eddies.length
            ? '<div style="margin:4px 0 6px 0"><div style="font-size:11.5px;color:#94a3b8;margin-bottom:2px">Active Eddies in View</div>' +
                rep.eddies.map(function (e) {
                  var ec = e.polarity === 'Warm Eddy' ? '#f87171' : '#60a5fa';
                  var wks = Math.max(1, Math.round(e.age_days / 7));
                  return '<button type="button" class="fe-chip fe-focus" data-lon="'+e.center[0]+'" data-lat="'+e.center[1]+'" style="cursor:pointer;border-color:' + ec + ';color:' + ec + '">' +
                    esc(e.eddy_id) + ' · ' + e.sst_f.toFixed(0) + '°F · ' + e.speed_kt.toFixed(1) + ' kt · ~' + wks + 'w</button>';
                }).join('') +
              '</div>'
            : '';

          drawer.innerHTML = (archive ? '<div class="fe-notice fe-notice-archive">Historical example · Dec 8–15, 2026 · Not current conditions</div>' : '') +
            '<div class="fe-head">' +
              '<div><h3>Fishing Briefing</h3><div class="fe-sub">Generated ' + esc(data.generated_est) + '</div></div>' +
              '<button type="button" id="fe-briefing-close" class="fe-close" aria-label="Close briefing">×</button>' +
            '</div>' +
            '<div class="fe-controls">' +
              '<button type="button" class="fe-scope" data-scope="view">Current View</button>' +
              (boatPos ? '<button type="button" class="fe-scope" data-scope="boat">Near Boat (40 nm)</button>' : '') +
              '<button type="button" class="fe-scope" data-scope="region">Full Region</button>' +
              '<select id="fe-pass-sel" '+(data.passes?.length?'':'hidden')+' style="flex:1;min-width:150px">' + passOpts + '</select>' +
            '</div>' +
            (rep.staleNotice ? '<div class="fe-notice fe-notice-stale">' + esc(rep.staleNotice) + '</div>' : '') +
            '<p style="margin:6px 0">' + esc(rep.headline) + '</p>' +
            breakChips +
            (rep.cloudNotice ? '<div class="fe-notice fe-notice-warn">' + esc(rep.cloudNotice) + '</div>' : '') +
            (rep.sstNotice ? '<div class="fe-notice fe-notice-info">' + esc(rep.sstNotice) + '</div>' : '') +
            (rep.weedlineNotice ? '<div class="fe-notice fe-notice-weed">' + esc(rep.weedlineNotice) + '</div>' : '') +
            eddyChips +
            wlCards +
            cards;

          drawer.querySelector('.fe-head').onclick = () => stow(true);
          drawer.querySelector('#fe-pass-sel').onchange = function (ev) {
            renderFronts(ev.target.value);
            drawDrawer();
          };
          drawer.querySelectorAll('.fe-scope').forEach(function (b) {
            b.onclick = function () { scope = b.dataset.scope; drawDrawer(); };
          });
          drawer.querySelectorAll('.fe-focus').forEach(function (b) {
            b.onclick = function () {
              var center = ol.proj.fromLonLat([Number(b.dataset.lon), Number(b.dataset.lat)]);
              map.getView().animate({ center: center, zoom: Math.max(map.getView().getZoom() || 7, 9), duration: 400 }); stow(true);
            };
          });
          drawer.querySelectorAll('.fe-scope').forEach(b => b.setAttribute('aria-pressed', b.dataset.scope === scope));
        }).catch(function (err) {
          if (!alive || request !== serial) return;
          layers.forEach(l => l.setVisible(false));
          drawer.innerHTML = '<div class="fe-head"><h3>Fishing Briefing</h3><button type="button" id="dismiss" class="fe-close" aria-label="Close">×</button></div>' +
            '<p class="fe-empty">No current briefing is published for this region yet.</p>' +
            '<button type="button" id="retry">Try again</button>';
          drawer.querySelector('.fe-head').onclick = () => stow(true);
          drawer.querySelector('#retry').onclick = open;
        });
      }

      const layers = [bait,eddy,layer, cbLayer, tbLayer, wlLayer,...Object.values(imagery).map(v=>v.raster)];
      // Suppress dashboard rasters and contours for this frame only, including
      // layers added asynchronously. Leave the base chart and user settings intact.
      function edgeChart(evt) {
        evt.frameState.layerStatesArray.forEach(function(state,i,states) {
          if ((state.zIndex >= 8 && state.zIndex <= 16) || [global._combinedUvLayer,global._combinedHeightLayer,global._combinedSlaContourLayer,global._combinedFrontLineLayer,global._combinedFrontDensityLayer].includes(state.layer)) states[i] = Object.assign({},state,{visible:false});
        });
      }
      function close() {
        map.un('precompose',edgeChart);
        map.render();
        ++serial; clearInterval(timer); banner.hidden=true; document.body.classList.remove('edge-mode');panelOpen=false;
        drawer.style.display = tip.style.display = 'none';
        if (layerPanel) layerPanel.classList.remove('fe-bl-visible');
        layers.forEach(l => l.setVisible(false));
        if (typeof config.onClose === 'function') config.onClose();

      }
      var panelOpen = false;
      // open(false) = map-overlay mode: the edge layers are the product and the
      // text drawer stays closed until the captain asks for it. open(true) shows
      // the full text briefing as well.
      function open(showPanel) {
        clearInterval(timer);
        map.un('precompose',edgeChart);
        map.on('precompose',edgeChart);
        document.body.classList.add('edge-mode');banner.hidden=false;
        panelOpen = showPanel !== false;
        stow(!panelOpen);
        if(payloadCache) controlsSync(payloadCache);
        if (layerPanel) layerPanel.classList.add('fe-bl-visible');
        if (panelOpen) {
          stow(false); drawer.style.display = 'block';
          drawer.textContent = 'Loading fishing briefing…';
          drawDrawer();
        } else {
          ensureData().then(function () {
            if (!alive || !layerPanel.classList.contains('fe-bl-visible')) return;
            applyVisibility();
            fitEdges();
          }).catch(function (err) { layerPanel.querySelector('[data-note]').textContent='Edge map unavailable: '+err.message; });
        }
        if (!archive) {
          timer = setInterval(function () {
            if (panelOpen) drawDrawer();
            else ensureData(true);
          }, REFRESH_MS);
        }
      }
      controls = {
        region: region, archive:archive,
        open: open,
        showPanel: function (on) { if (on) open(true); else { panelOpen = false; drawer.style.display = 'none'; } },
        isPanelOpen: function () { return panelOpen; },
        close: close,
        destroy() { alive = false; close(); banner.remove(); drawer.remove(); tip.remove(); if (layerPanel) layerPanel.remove(); layers.forEach(l => map.removeLayer(l)); },
      };
      var HIT_OPTS = { hitTolerance: 6 }; // thin 1.5–3 px lines are hard to tap otherwise

      // Fishing-only hover tooltip (pointermove): fronts, temp/color breaks, weedlines only
      var tip = document.createElement('div');
      tip.id = 'fe-briefing-tip';
      tip.style.display = 'none';
      var tipHost = map.getTargetElement ? map.getTargetElement() : null;
      if (tipHost) { if (!tipHost.style.position) tipHost.style.position = 'relative'; tipHost.appendChild(tip); }
      map.on('pointermove', function (evt) {
        if (!tipHost || evt.dragging || (drawer.style.display==='block' && !drawer.classList.contains('stowed'))) { tip.style.display = 'none'; return; }
        var found = null;
        map.forEachFeatureAtPixel(evt.pixel, function (ft, lyr) {
          if (lyr === eddy) found=['eddy',ft.get('briefingEddy')];
          else if (lyr === wlLayer) found = ['weed', ft.get('briefingWeedline')];
          else if (lyr === tbLayer) found = ['temp', ft.get('briefingTempBreak')];
          else if (lyr === layer || lyr === bait) found = ['front', ft.get('briefingFront')];
          else if (lyr === cbLayer) found = ['color', ft.get('briefingColorBreak')];
          return found;
        }, HIT_OPTS);
        var lines = found ? tooltipLines(found[0], found[1]) : null;
        if (!lines) { tip.style.display = 'none'; tipHost.style.cursor = ''; return; }
        tip.innerHTML = '<b>' + esc(lines[0]) + '</b><br>' + esc(lines[1]) + '<br><i style="color:#94a3b8">' + esc(lines[2]) + '</i>';
        tip.style.left = (evt.pixel[0] + 14) + 'px';
        tip.style.top = (evt.pixel[1] + 14) + 'px';
        tip.style.display = 'block';
        tipHost.style.cursor = 'pointer';
      });

      map.on('singleclick',function(evt){
        if(!alive||banner.hidden)return;
        const ft=map.forEachFeatureAtPixel(evt.pixel,f=>f,{hitTolerance:10,layerFilter:l=>[layer,cbLayer,tbLayer,wlLayer,bait,eddy].includes(l)});
        tip.style.display='none';
        if(!ft)return;
        const t=ft.get('briefingTempBreak'),c=ft.get('briefingColorBreak'),f=ft.get('briefingFront'),e=ft.get('briefingEddy'),w=ft.get('briefingWeedline');
        let title,rows;
        if(t){title='Temperature break';rows=[t.cold_f+' → '+t.warm_f+' °F','Peak change '+t.peak_break_f+' °F / 5 nm',t.len_nm+' nm long',payloadCache.data_freshness.sst?.timestamp_est];}
        if(c){title=c.color_label||'Color break';rows=[c.low_chl+' → '+c.high_chl+' mg/m³',c.ratio+'× chlorophyll change',c.len_nm+' nm long',payloadCache.data_freshness.chl_nowchl?.timestamp_est];}
        if(f){title=f.title;rows=[f.score+'/100 · '+f.tier+' confidence',f.len_nm+' nm long',f.depth_ft!=null?f.depth_ft+' ft deep':'',f.wind_kt!=null?'Wind '+f.wind_kt+' kt '+(f.wind_from||''):'',f.pass_est];}
        if(w){title=w.tier;rows=[w.len_nm+' nm long',w.scan_est,w.play_tip];}
        if(e){title=e.eddy_id+' · '+e.polarity;rows=[e.anchor?'MUNSTER anchor '+e.anchor+' UTC':'',e.radius_nm!=null?'Radius '+e.radius_nm+' nm':'',e.sst_f!=null?'SST '+e.sst_f+' °F':'',e.speed_kt!=null?'Mean speed '+e.speed_kt+' kt':'',e.age_days!=null?'Estimated age '+(e.censored?'at least ':'')+e.age_days+' days':'',e.age_note||'',e.tip];}
        if(!title)return;
        const key=t?'temp':c?'color':e?'eddy':w?'weed':isBait(f)?'bait':'sar';
        if(!archive && payloadCache.edge_times?.[key]){
          if(t||c)rows.pop();
          rows.push(e?'Tracked through '+payloadCache.edge_times[key].slice(0,10)+' UTC':'Observed '+new Date(payloadCache.edge_times[key]).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET');
        }
        const pt=e?e.center:ol.proj.toLonLat(evt.coordinate,map.getView().getProjection());
        ++serial;panelOpen=false;stow(false);drawer.style.display='block';drawer.scrollTop=0;
        drawer.innerHTML='<div class="fe-head"><h3>'+esc(title)+'</h3><button class="fe-close" aria-label="Close">×</button></div>'+
          (archive?'<strong>Historical example · not live</strong>':'')+
          rows.filter(Boolean).map(v=>'<div style="margin-top:6px">'+esc(v)+'</div>').join('')+
          (f?formatBreakdownHtml(f):'')+
          '<small>'+pt[1].toFixed(3)+'°N · '+Math.abs(pt[0]).toFixed(3)+'°W</small>'+
          '<button class="fe-scope" id="fe-back-brief">Full briefing</button>';
        drawer.querySelector('.fe-head').onclick=()=>stow(true);
        drawer.querySelector('#fe-back-brief').onclick=()=>open(true);
      });
    }

    if (typeof document !== 'undefined') mountUi();
    // Layer control surface for the product panel: one switch per edge type.
    function setLayerVisible(kind, visible) {
      if(kind==='bait'||kind==='eddy'){(kind==='bait'?bait:eddy).setVisible(visible);return true;}
      if (kind === 'sar') showFronts = !!visible;
      else if (kind === 'temp') showTempBreaks = !!visible;
      else if (kind === 'color') showColorBreaks = !!visible;
      else if (kind === 'weed') showWeedlines = !!visible;
      else return false;
      applyVisibility();
      return true;
    }

    return {
      ...controls, ensureData: ensureData,
      renderColorBreaks: renderColorBreaks,
      renderFronts: renderFronts,
      renderTempBreaks: renderTempBreaks,
      renderWeedlines: renderWeedlines,
      setLayerVisible: setLayerVisible,
      layerCounts: layerCounts,
    };
  }

  var api = {
    filterByBbox: filterByBbox,
    segmentHitsBox: segmentHitsBox,
    briefingAgeHours: briefingAgeHours,
    tooltipLines: tooltipLines,
    haversineNm: haversineNm,
    rankTargets: rankTargets,
    synthesizeBriefing: synthesizeBriefing,
    formatBreakdownHtml: formatBreakdownHtml,
    init: init,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FishEdgeBriefing = api;
})(typeof window !== 'undefined' ? window : globalThis);

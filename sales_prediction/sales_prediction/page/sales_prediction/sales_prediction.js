frappe.pages["sales-prediction"].on_page_load = function (wrapper) {
  const page = frappe.ui.make_app_page({
    parent: wrapper,
    title: "📈 Sales Prediction",
    single_column: true,
  });

  // ── 1. Inject UI Controls, CSS, & HTML Template together ──────────
  const body = $(wrapper).find(".page-content");
  body.html(`
    <div id="sp-root" style="padding: 20px; font-family: var(--font-stack);">
      
      <div id="sp-filter-bar" style="
          display: flex;
          gap: 16px;
          align-items: flex-end;
          background: var(--card-bg);
          border: 1px solid var(--border-color);
          border-radius: var(--border-radius-lg);
          padding: 16px;
          margin-bottom: 24px;">
        
        <div style="flex: 1; max-width: 200px;">
          <label class="sp-control-label">Aggregation</label>
          <select id="sp-freq" class="form-control input-sm" style="cursor: pointer; font-weight: 500;">
            <option value="D">Daily</option>
            <option value="W">Weekly</option>
            <option value="MS" selected>Monthly</option>
          </select>
        </div>

        <div style="flex: 1; max-width: 200px;">
          <label class="sp-control-label">Forecast Periods</label>
          <input id="sp-periods" type="number" class="form-control input-sm" value="120" min="1" max="1000" />
        </div>

        <div>
          <button id="sp-btn-refresh" class="btn btn-primary btn-sm" style="font-weight: 600; padding: 4px 16px;">
            Calculate Forecast
          </button>
        </div>
      </div>

      <div id="sp-summary" style="
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 16px;
          margin-bottom: 24px;">
        
        <div class="sp-card">
          <div class="sp-card-label">Historical Data</div>
          <div class="sp-card-value" id="val-datapoints">—</div>
          <div class="sp-card-sub" id="val-daterange">Loading...</div>
        </div>
        
        <div class="sp-card">
          <div class="sp-card-label" id="lbl-last">Historical Balance</div>
          <div class="sp-card-value" id="val-last">—</div>
        </div>
        
        <div class="sp-card">
          <div class="sp-card-label" id="lbl-next">Forecast Projection</div>
          <div class="sp-card-value" id="val-next">—</div>
        </div>
        
        <div class="sp-card" id="card-growth">
          <div class="sp-card-label">Predicted Growth</div>
          <div class="sp-card-value" id="val-growth">—</div>
        </div>
      </div>

      <div style="background: var(--card-bg); border: 1px solid var(--border-color);
                  border-radius: var(--border-radius-lg); padding: 20px;">
        <div id="sp-chart" style="width: 100%; height: 420px; display: none;"></div>
        <div id="sp-status" style="text-align: center; padding: 40px; color: var(--text-muted);">
          Initializing forecast module...
        </div>
      </div>
    </div>

    <style>
      .sp-control-label {
        font-size: 12px;
        font-weight: 600;
        color: var(--text-muted);
        margin-bottom: 6px;
        display: block;
      }
      .sp-card {
        background: var(--card-bg);
        border: 1px solid var(--border-color);
        border-radius: var(--border-radius-lg);
        padding: 20px;
        transition: box-shadow 0.2s, transform 0.2s;
      }
      .sp-card:hover { 
        box-shadow: var(--shadow-md);
        transform: translateY(-2px);
      }
      .sp-card-label {
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: var(--text-muted);
        margin-bottom: 8px;
      }
      .sp-card-value {
        font-size: 24px;
        font-weight: 700;
        color: var(--text-color);
      }
      .sp-card-sub {
        font-size: 12px;
        color: var(--text-muted);
        margin-top: 4px;
      }
    </style>
  `);

  // ── 2. Bind Event Listeners ────────────────────────────────────────
  body.on("change", "#sp-freq, #sp-periods", function () {
    loadForecast();
  });

  body.on("click", "#sp-btn-refresh", function () {
    loadForecast();
  });

  // ── 3. Load Plotly & Trigger Initial Runtime ──────────────────────
  frappe.require("https://cdn.plot.ly/plotly-2.26.0.min.js", function() {
    loadForecast();
  });

  function formatCurrency(amount) {
    const currency = frappe.boot.sysdefaults.currency || "BDT";
    return currency + " " + Number(amount || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  // ── 4. Main Data Fetching & Rendering Logic ────────────────────────
  function loadForecast() {
    // Read directly from our local HTML form DOM elements
    const freq = $("#sp-freq").val() || "MS";
    const periods = parseInt($("#sp-periods").val()) || 120;

    $("#sp-status").text(`Running Prophet engine (${freq} / ${periods} periods)...`).show();
    $("#sp-chart").hide();

    frappe.call({
      method: "sales_prediction.api.get_sales_forecast",
      args: { periods: periods, freq: freq },
      callback(r) {
        if (r.exc || !r.message) {
          $("#sp-status").text("Error compiling forecast model.");
          return;
        }

        const { historical, forecast, summary } = r.message;

        if (!historical || historical.length === 0) {
          $("#sp-status").text("Insufficient historical data to render projections.");
          return;
        }

        // ── Update Summary Cards text and figures dynamically ────────
        $("#val-datapoints").text(summary.data_points + " Records");
        $("#val-daterange").text(`${summary.history_from} → ${summary.history_to}`);
        $("#val-last").text(formatCurrency(summary.last_period_revenue));
        $("#val-next").text(formatCurrency(summary.next_period_predicted));

        const unitName = summary.period_name || "Periods";
        $("#lbl-last").text(`Last ${summary.forecast_periods} ${unitName} Revenue`);
        $("#lbl-next").text(`Next ${summary.forecast_periods} ${unitName} (Predicted)`);

        const g = summary.growth_pct;
        const sign = g >= 0 ? "▲ +" : "▼ ";
        const color = g >= 0 ? "var(--green-500, #28a745)" : "var(--red-500, #e53935)";
        $("#val-growth").text(sign + g + "%").css("color", color);

        // ── Map Plotly Data Traces ───────────────────────────────────
        const histDates   = historical.map(d => d.date);
        const histRevenue = historical.map(d => d.revenue);
        const fcDates     = forecast.map(d => d.date);
        const fcPredicted = forecast.map(d => d.predicted);
        const fcUpper     = forecast.map(d => d.upper_bound);
        const fcLower     = forecast.map(d => d.lower_bound);

        const traces = [
          {
            x: [...fcDates, ...fcDates.slice().reverse()],
            y: [...fcUpper, ...fcLower.slice().reverse()],
            fill: "toself",
            fillcolor: "rgba(255, 107, 53, 0.12)",
            line: { color: "transparent" },
            name: "80% Confidence Range",
            type: "scatter",
            hoverinfo: "skip",
          },
          {
            x: histDates,
            y: histRevenue,
            mode: "lines",
            name: "Actual Revenue",
            line: { color: "#5282FF", width: 2 },
            type: "scatter",
          },
          {
            x: fcDates,
            y: fcPredicted,
            mode: "lines",
            name: "Forecast Trend",
            line: { color: "#FF6B35", width: 2.5, dash: "dot" },
            type: "scatter",
          },
        ];

        const currentCurrency = frappe.boot.sysdefaults.currency || "BDT";
        const layout = {
          paper_bgcolor: "rgba(0,0,0,0)",
          plot_bgcolor:  "rgba(0,0,0,0)",
          margin: { t: 20, r: 20, b: 60, l: 90 },
          xaxis: {
            showgrid: false,
            tickfont: { size: 11, color: "var(--text-muted)" },
          },
          yaxis: {
            gridcolor: "rgba(128,128,128,0.15)",
            tickprefix: currentCurrency + " ",
            tickfont: { size: 11, color: "var(--text-muted)" },
          },
          legend: { 
            orientation: "h", 
            y: -0.2,
            font: { color: "var(--text-color)" }
          },
          hovermode: "x unified",
        };

        $("#sp-status").hide();
        $("#sp-chart").show();
        Plotly.react("sp-chart", traces, layout, { responsive: true });
      },
      error() {
        $("#sp-status").text("Failed to connect to backend engine.");
      },
    });
  }
};
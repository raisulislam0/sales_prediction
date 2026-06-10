import frappe
import pandas as pd
from prophet import Prophet

VALID_FREQS = {"D", "W", "MS"}


@frappe.whitelist()
def get_sales_forecast(periods=180, freq="MS"):

    # ── 0. Validate inputs ─────────────────────────────────────────────
    try:
        periods = int(periods)
    except (ValueError, TypeError):
        frappe.throw("Invalid value for 'periods'. Must be a whole number.")

    if not (1 <= periods <= 3650):
        frappe.throw("'periods' must be between 1 and 3650.")

    if freq not in VALID_FREQS:
        frappe.throw(
            f"Invalid frequency '{freq}'. "
            f"Allowed values: D (Daily), W (Weekly), MS (Monthly)."
        )

    # ── 1. Fetch data ──────────────────────────────────────────────────
    raw = frappe.db.sql(
        """
        SELECT
            si.posting_date   AS ds,
            SUM(si.net_total) AS y
        FROM   `tabSales Invoice` si
        WHERE  si.docstatus = 1
          AND  si.posting_date IS NOT NULL
          AND  si.posting_date <= CURDATE() 
        GROUP  BY si.posting_date
        ORDER  BY si.posting_date ASC
        """,
        as_dict=True,
    )

    if not raw:
        frappe.throw("No submitted Sales Invoice data found.")

    # ── 2. Build DataFrame ─────────────────────────────────────────────
    df = pd.DataFrame([{"ds": r.ds, "y": float(r.y or 0)} for r in raw])
    df["ds"] = pd.to_datetime(df["ds"])
    df["y"]  = df["y"].astype(float)

    if freq != "D":
        df = (
            df.set_index("ds")
            .resample(freq)["y"]
            .sum()
            .reset_index()
        )

    df = df[df["y"] > 0].reset_index(drop=True)

    if len(df) < 10:
        frappe.throw("Not enough data. Need at least 10 data points.")

    # ── 3. Train Prophet ───────────────────────────────────────────────
    try:
        model = Prophet(
            yearly_seasonality=True,
            weekly_seasonality=(freq == "D"),
            daily_seasonality=False,
            interval_width=0.80,
        )
        model.fit(df)
    except Exception:
        frappe.log_error(
            frappe.get_traceback(),
            "Sales Prediction: Prophet training failed",
        )
        frappe.throw(
            "Forecast model failed to train. Check the error log for details."
        )

    # ── 4. Forecast ────────────────────────────────────────────────────
    future   = model.make_future_dataframe(periods=periods, freq=freq)
    forecast = model.predict(future)

    # ── 5. Serialize — cast numpy types to native Python ──────────────
    def to_py(val):
        """numpy scalar → Python float, clamped to 0 (revenue ≥ 0)."""
        try:
            return max(0.0, float(val))
        except Exception:
            return 0.0

    cutoff = df["ds"].max()

    historical = [
        {"date": str(row["ds"])[:10], "revenue": float(row["y"])}
        for _, row in df.iterrows()
    ]

    forecast_rows = forecast[forecast["ds"] > cutoff][
        ["ds", "yhat", "yhat_lower", "yhat_upper"]
    ]

    forecast_list = [
        {
            "date":        str(row["ds"])[:10],
            "predicted":   to_py(row["yhat"]),
            "lower_bound": to_py(row["yhat_lower"]),
            "upper_bound": to_py(row["yhat_upper"]),
        }
        for _, row in forecast_rows.iterrows()
    ]

    # ── 6. Summary ─────────────────────────────────────────────────────
    lookback = min(periods, len(df))
    
    last_actual = float(df.tail(lookback)["y"].sum())
    next_pred   = float(sum(r["predicted"] for r in forecast_list)) 

    growth_pct = round(
        ((next_pred - last_actual) / last_actual * 100)
        if last_actual else 0,
        1,
    )

    # Human-readable period label passed to the JS so card headers stay correct.
    period_name = {"D": "Days", "W": "Weeks", "MS": "Months"}.get(freq, "Periods")

    return {
        "historical": historical,
        "forecast":   forecast_list,
        "summary": {
            "data_points":            len(df),
            "history_from":           str(df["ds"].min())[:10],
            "history_to":             str(cutoff)[:10],
            "forecast_periods":       periods,
            "period_name":            period_name,
            "last_period_revenue":    round(last_actual, 2),
            "next_period_predicted":  round(next_pred, 2),
            "growth_pct":             growth_pct,
        },
    }
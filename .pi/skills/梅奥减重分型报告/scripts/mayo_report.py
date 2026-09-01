#!/usr/bin/env python3
"""
梅奥减重分型报告 · HTML 渲染 + PDF 生成
=========================================
渲染引擎：claude-design 风格（克制用色、排版驱动层级、反 AI 审美）
PDF 引擎：Edge Headless（Windows 零额外依赖）

设计原则（遵循 claude-design skill）：
  - 全文单一主色 + 状态色，不用渐变彩虹
  - 用字号/字重/间距做层级，不靠卡片堆叠
  - 无玻璃拟态、无大渐变背景、emoji 仅保留语义用途
  - 雷达图和分数条由真实数据驱动
  - 打印优先：单栏纸面，干净的 @media print
"""

from html import escape as esc_html
import json
import math
import os
import subprocess
import sys
import webbrowser
from datetime import datetime
from typing import Dict, List, Optional

from mayo_classifier import (
    TYPE_INFO,
    TYPE_COLORS,
    classify,
    auto_adjust_with_bmi,
    run_interactive,
)


# ──────────────────────────────────────────────
# SVG 雷达图生成（原生 SVG，数据驱动）
# ──────────────────────────────────────────────

def generate_radar(scores: Dict[str, int], size: int = 320) -> str:
    """生成 4 维度雷达图 SVG 字符串。"""
    cx, cy = size / 2, size / 2
    max_r = size * 0.32
    keys = ["brain", "gut", "emotion", "metabolism"]
    n = len(keys)
    angle_offsets = {k: -90 + 360 * i / n for i, k in enumerate(keys)}

    def polar(angle_deg, radius):
        rad = math.radians(angle_deg)
        x = cx + radius * math.cos(rad)
        y = cy + radius * math.sin(rad)
        return x, y

    max_score = 25

    def score_to_radius(score):
        return (score / max_score) * max_r

    # 同心网格
    grid_circles = []
    for ratio in [0.25, 0.5, 0.75, 1.0]:
        r = max_r * ratio
        grid_circles.append(
            '  <circle cx="{}" cy="{}" r="{:.0f}" fill="none" stroke="#e5e7eb" stroke-width="1"/>'.format(cx, cy, r)
        )

    # 轴线
    axis_lines = []
    for k in keys:
        x, y = polar(angle_offsets[k], max_r)
        axis_lines.append(
            '  <line x1="{}" y1="{}" x2="{:.0f}" y2="{:.0f}" stroke="#d1d5db" stroke-width="1"/>'.format(cx, cy, x, y)
        )

    # 数据多边形
    points = []
    for k in keys:
        r = score_to_radius(scores.get(k, 0))
        x, y = polar(angle_offsets[k], r)
        points.append("{:.0f},{:.0f}".format(x, y))

    polygon_points = " ".join(points)

    # 数据点 + 标签
    dots = []
    labels = []
    for k in keys:
        r = score_to_radius(scores.get(k, 0))
        x, y = polar(angle_offsets[k], r)
        color = TYPE_COLORS[k]["primary"]
        dots.append('  <circle cx="{:.0f}" cy="{:.0f}" r="5" fill="{}"/>'.format(x, y, color))

        lx, ly = polar(angle_offsets[k], max_r + 28)
        name = TYPE_INFO[k]["name"]
        score = scores.get(k, 0)
        labels.append('  <text x="{:.0f}" y="{:.0f}" text-anchor="middle" font-size="13" font-weight="600" fill="#374151">{}</text>'.format(lx, ly, name))
        labels.append('  <text x="{:.0f}" y="{:.0f}" text-anchor="middle" font-size="11" fill="#9ca3af">{}/25</text>'.format(lx, ly + 14, score))

    svg = (
        '<svg viewBox="0 0 {size} {size}" width="{size}" height="{size}" xmlns="http://www.w3.org/2000/svg">\n'
        '{grid}\n'
        '{axes}\n'
        '  <polygon points="{pts}" fill="rgba(13,148,136,0.10)" stroke="#0d9488" stroke-width="2"/>\n'
        '{dots}\n'
        '{labels}\n'
        '</svg>'
    ).format(
        size=size,
        grid="\n".join(grid_circles),
        axes="\n".join(axis_lines),
        pts=polygon_points,
        dots="\n".join(dots),
        labels="\n".join(labels),
    )
    return svg


# ──────────────────────────────────────────────
# HTML 渲染（claude-design 风格）
# ──────────────────────────────────────────────

def level_badge(level: str):
    """返回等级标签的 CSS class 和文字。"""
    mapping = {
        "high": ("tag-high", "高度倾向"),
        "moderate": ("tag-mid", "中度倾向"),
        "low": ("tag-low", "低度倾向"),
    }
    return mapping.get(level, ("tag-low", ""))


def generate_html(
    result: Dict,
    patient_name: str = "",
    gender: str = "",
    age: str = "",
    profile: Optional[Dict] = None,
) -> str:
    """根据判型结果生成 claude-design 风格的 HTML 报告。

    profile: 可选的患者档案数据（Phase 2 个性化数据管道），支持以下字段：
        weight_history: {"initial": float, "current": float, "goal": float, "week": int, "trend_note": str}
        nutrition: {"protein_g": float, "protein_target": str, "fiber_g": float, "fiber_target": str,
                    "water_ml": int, "water_target": str, "calories": int, "calories_target": str}
        behaviors: {"food_diary": str, "binge_time": str, "binge_note": str}
        medical: {"hypothyroidism": bool, "notes": str}
        compliance: {"score": int, "weak_area": str}
        strategies: [{"phase": str, "title": str, "items": [str], "done": [bool]}]
    无 profile 或 profile 为空时，回退到通用报告。
    """
    details = result["details"]
    primary = result["primary"]
    bmi = result.get("bmi")
    bmi_note = result.get("bmi_note")
    today = datetime.now().strftime("%Y-%m-%d")
    profile = profile or {}

    p_info = TYPE_INFO[primary]
    p_detail = details[primary]
    p_score = p_detail["total"]
    p_level_cn = {"high": "高度倾向", "moderate": "中度倾向", "low": "低度倾向"}
    p_label = p_level_cn.get(p_detail["level"], "")

    # 分型判定结果文案
    if result["type"] == "mixed" and result.get("secondary"):
        sec_info = TYPE_INFO[result["secondary"]]
        verdict_title = p_info["name"] + " + " + sec_info["name"]
    else:
        verdict_title = p_info["name"]

    # 主分型描述
    primary_descs = {
        "brain": "大脑对食物信号过度敏感，饱腹感信号弱，进食后仍渴望食物",
        "gut": "胃肠排空较快，饥饿激素水平偏高，餐后快速产生饥饿感",
        "emotion": "情绪波动是进食行为的主要驱动力，非生理性饥饿占比高",
        "metabolism": "基础代谢率偏低，能量消耗效率低，减重比常人困难",
    }

    # 按分数降序排列
    score_order = sorted(details.keys(), key=lambda k: details[k]["total"], reverse=True)
    bar_colors = {"high": "#dc2626", "moderate": "#d97706", "low": "#6b7280"}

    # ── 分数条 ──
    score_rows = []
    for key in score_order:
        d = details[key]
        pct = d["total"] / 25 * 100
        color = bar_colors.get(d["level"], "#6b7280")
        row = (
            '        <div class="score-row">\n'
            '          <div class="score-label">{} {}</div>\n'
            '          <div class="score-bar-wrap"><div class="score-bar" style="width:{}%;background:{};"></div></div>\n'
            '          <div class="score-value">{}/25</div>\n'
            '        </div>'
        ).format(d["icon"], d["name"], int(pct), color, d["total"])
        score_rows.append(row)
    score_rows_html = "\n".join(score_rows)

    # ── 雷达图 ──
    radar_svg = generate_radar(result.get("raw_scores", {}))

    # ── 分型解读（基于论文科学机制） ──
    interpretations = {
        "brain": {
            "high": (
                "饱足感阈值偏高，需要比常人更大的食物容量才能达到饱足。"
                "Acosta (2015) 研究显示，肥胖人群达到饱足所需的容量显著更高（n=509, P=.038），"
                "餐后 PYY（饱腹激素）峰值降低。这不是意志力问题，而是饱足信号传导效率降低。"
                "建议采用高蛋白高纤维饮食延长饱足感、减慢进食速度（每餐≥20分钟）、使用小餐具控制份量。"
            ),
            "moderate": "有一定程度的饱足感阈值升高，进食后满足感偏低。注意进食速度和环境控制，减少视觉食物刺激。",
            "low": "饱足感机制正常，进食后能有效获得满足感。",
        },
        "gut": {
            "high": (
                "胃排空速率偏快，餐后饱腹感维持时间短。"
                "Acosta (2015) 发现肥胖与固体（P<.001）和液体（P=.011）胃排空加速显著相关，"
                "餐后 PYY 降低进一步削弱了饱腹信号。建议少食多餐、增加膳食纤维延缓胃排空、"
                "优先选择低升糖指数（GI）食物、餐前补充蛋白质。"
            ),
            "moderate": "胃排空速率略有偏快，饱腹感维持时间稍短。建议两餐间安排蛋白质加餐（坚果、酸奶）。",
            "low": "胃排空速率正常，饱腹感维持良好。",
        },
        "emotion": {
            "high": (
                "情绪波动通过奖赏回路驱动非生理性进食。"
                "Acosta (2015) 的主成分分析中，心理因素是独立于胃肠功能的肥胖维度（解释 13% 变异），"
                "焦虑和抑郁评分较高与生活方式干预后减重效果较差相关。"
                "建议建立情绪-饮食日记、用非进食方式（散步、冥想）替代情绪性进食、"
                "必要时寻求专业心理咨询支持。"
            ),
            "moderate": "情绪与进食行为有一定关联，压力时期易出现冲动进食。建议留意触发情绪，提前准备替代方案。",
            "low": "情绪对进食行为影响不大，能较好地管理压力性饮食。",
        },
        "metabolism": {
            "high": (
                "静息能量消耗（REE）可能偏低，减重比常人困难。"
                "Acosta (2021) 的 450 人队列中，低代谢率型（Slow Burn）是四表型之一，"
                "表型定制干预（低热量饮食+高强度间歇训练+运动后蛋白质补充）12 周减重 7.4kg。"
                "建议增加力量训练提升基础代谢、保证充足睡眠、每餐摄入足量蛋白质。"
                "如减重极度困难，建议检查甲状腺功能。"
            ),
            "moderate": "代谢水平略有偏低。建议适当增加日常活动量和肌肉锻炼，注意蛋白质摄入。",
            "low": "代谢水平正常，能量消耗效率良好。",
        },
    }

    # 科学基础（每个分型的机制说明，显示在解读卡片底部）
    science_notes = {
        "brain": "机制：饱足感阈值升高（volume to fullness↑）、餐后 PYY↓ · 来源：Acosta 2015 Gastroenterology",
        "gut": "机制：胃排空加速（GE T1/2↓）、餐后 PYY↓、GLP-1↑ · 来源：Acosta 2015 Gastroenterology",
        "emotion": "机制：心理因素独立维度（PCA 解释 13% 变异）、焦虑/抑郁→减重效果↓ · 来源：Acosta 2015 Gastroenterology",
        "metabolism": "机制：静息能量消耗降低（REE↓）· 来源：Acosta 2021 Obesity Phenotyping Study",
    }

    interp_cards = []
    # 个性化补充文案（从 profile 提取，按分型匹配）
    behaviors = profile.get("behaviors", {})
    medical = profile.get("medical", {})
    compliance = profile.get("compliance", {})

    for key in score_order:
        d = details[key]
        if d["level"] == "low":
            continue
        badge_cls, badge_text = level_badge(d["level"])
        text = interpretations[key][d["level"]]
        sci_note = science_notes.get(key, "")

        # 拼接 profile 个性化补充
        personal = []
        if key == "emotion":
            if behaviors.get("binge_time"):
                personal.append("<strong>{} 是您的高危时段</strong>".format(behaviors["binge_time"]))
            if behaviors.get("binge_note"):
                personal.append(behaviors["binge_note"])
            if behaviors.get("food_diary"):
                personal.append("您已在坚持饮食日记（{} 天数），建议增加情绪标记列".format(behaviors["food_diary"]))
        elif key == "brain":
            if behaviors.get("food_cue_trigger"):
                personal.append(behaviors["food_cue_trigger"] + "，视觉刺激对您影响较大")
        elif key == "metabolism":
            if medical.get("hypothyroidism"):
                med_str = "您有甲减史"
                if medical.get("medication"):
                    med_str += "（{}）".format(medical["medication"])
                personal.append(med_str + "，代谢效率可能被低估")
            if compliance.get("sleep_hours") and compliance["sleep_hours"] < 7:
                personal.append("睡眠 {:.1f}h 偏少".format(compliance["sleep_hours"]))
                if compliance.get("sleep_note"):
                    personal.append(compliance["sleep_note"])

        personal_html = ""
        if personal:
            personal_html = '<p class="personal-note">' + "；".join(personal) + "。</p>"

        card = (
            '        <div class="card">\n'
            '          <div class="card-head">\n'
            '            {} {}\n'
            '            <span class="tag {}">{}</span>\n'
            '          </div>\n'
            '          <p>{}</p>\n'
            '          {}\n'
            '          <p class="sci-note">{}</p>\n'
            '        </div>'
        ).format(d["icon"], d["name"], badge_cls, badge_text, text, personal_html, sci_note)
        interp_cards.append(card)
    interp_html = "\n".join(interp_cards)

    # ── 策略建议 ──
    strategies = {
        "brain": [
            "每餐用时 ≥ 20 分钟，每口咀嚼 20 次以上",
            "餐前喝一碗清汤或吃一份蔬菜增加饱腹感",
            "使用小号餐盘和碗，利用视觉错觉减少食量",
            "将高热量零食放在看不见、不方便拿到的地方",
        ],
        "gut": [
            "采用少食多餐制（3 正餐 + 2 加餐）",
            "增加膳食纤维摄入（全谷物、豆类、蔬菜）",
            "每餐保证足量蛋白质（鸡蛋、鱼、瘦肉、豆腐）",
            "优先选择低升糖指数（GI）食物",
        ],
        "emotion": [
            "建立饮食情绪日记，记录「何时吃 + 什么心情」",
            "用运动、冥想、深呼吸替代情绪性进食",
            "感到想吃东西时先散步 10 分钟再做决定",
            "寻求朋友、家人或专业心理咨询支持",
        ],
        "metabolism": [
            "每周 2-3 次力量训练（深蹲、举重、弹力带）增加肌肉量",
            "保证每晚 7-8 小时高质量睡眠",
            "每餐摄入足量蛋白质（体重 kg × 1.2-1.5g）",
            "每日步数目标 8000 步以上",
        ],
    }

    strategy_cards = []
    for key in score_order:
        d = details[key]
        if d["level"] == "low":
            continue
        items_html = "\n".join("            <li>{}</li>".format(s) for s in strategies[key])
        card = (
            '        <div class="card">\n'
            '          <div class="card-head">{} {} · 建议</div>\n'
            '          <ul class="advice-list">\n'
            '{}\n'
            '          </ul>\n'
            '        </div>'
        ).format(d["icon"], d["name"], items_html)
        strategy_cards.append(card)
    strategy_html = "\n".join(strategy_cards)

    # ── Phase 2: 个性化板块（所有板块可选，有数据才生成）──
    profile_sections = []

    # 板块1：减重进展
    wh = profile.get("weight_history")
    if wh and wh.get("initial") and wh.get("current") and wh.get("goal"):
        init_w = wh["initial"]
        curr_w = wh["current"]
        goal_w = wh["goal"]
        lost = init_w - curr_w
        total_need = init_w - goal_w
        pct = round(lost / total_need * 100, 1) if total_need > 0 else 0
        week = wh.get("week", "")
        week_badge = "第 {} 周".format(week) if week else ""
        trend_note = wh.get("trend_note", "")

        section_html = (
            '      <section>\n'
            '        <h2>减重进展 <span class="badge">{}</span></h2>\n'
            '        <div class="progress-row">\n'
            '          <div class="progress-label">\n'
            '            <span>初始 {} kg</span>\n'
            '            <span style="color:var(--accent);font-weight:600;">当前 {} kg</span>\n'
            '            <span>目标 {} kg</span>\n'
            '          </div>\n'
            '          <div class="progress-track">\n'
            '            <div class="progress-bar" style="width:{}%;background:linear-gradient(90deg,#0d9488,#14b8a6);"></div>\n'
            '          </div>\n'
            '        </div>\n'
            '        <p style="font-size:13px;color:var(--muted);">已减重 <strong style="color:var(--ok);">{} kg</strong>（完成目标 {}%）{}</p>\n'
            '      </section>'
        ).format(week_badge, init_w, curr_w, goal_w, pct, lost, pct,
                 "。" + esc_html(str(trend_note)) if trend_note else "")
        profile_sections.append(section_html)

    # 板块2：营养摄入分析
    nut = profile.get("nutrition")
    if nut:
        rows = []
        def nut_row(label, value, target, unit=""):
            if value is None:
                return ""
            v_str = "{}{}".format(value, unit) if not target else "{}{} <span style=\"color:var(--muted);font-weight:400;\">/ {}</span>".format(value, unit, target)
            # 判断是否异常
            cls = ""
            if target:
                if isinstance(value, (int, float)):
                    if "protein" in label.lower() and isinstance(target, str) and "65" in target:
                        if value < 60: cls = "warn"
                    if "纤维" in label and isinstance(target, str) and "25" in target:
                        if value < 15: cls = "danger"
                    if "饮水" in label and isinstance(target, str) and "2000" in target:
                        if value < 1500: cls = "danger"
            return (
                '          <div class="data-row">\n'
                '            <span class="label">{}</span>\n'
                '            <span class="value {}">{}</span>\n'
                '          </div>'
            ).format(label, cls, v_str)

        nr = []
        if nut.get("calories") is not None:
            nr.append(nut_row("日均热量", nut["calories"], nut.get("calories_target", ""), " kcal"))
        if nut.get("protein_g") is not None:
            nr.append(nut_row("蛋白质", nut["protein_g"], nut.get("protein_target", ""), "g"))
        if nut.get("fiber_g") is not None:
            nr.append(nut_row("膳食纤维", nut["fiber_g"], nut.get("fiber_target", ""), "g"))
        if nut.get("water_ml") is not None:
            nr.append(nut_row("饮水", nut["water_ml"], nut.get("water_target", ""), "ml"))

        if nr:
            nut_note = nut.get("note", "")
            nut_note_html = '<p style="margin-top:12px;font-size:13px;color:var(--muted);">{}</p>'.format(esc_html(str(nut_note))) if nut_note else ""
            section_html = (
                '      <section>\n'
                '        <h2>营养摄入分析 <span class="badge">最近一周平均</span></h2>\n'
                '        <div class="card">\n'
                '{}\n'
                '        </div>\n'
                '{}\n'
                '      </section>'
            ).format("\n".join(nr), nut_note_html)
            profile_sections.append(section_html)

    # 板块3：个性化分阶段策略
    pstrat = profile.get("strategies")
    if pstrat and isinstance(pstrat, list):
        phase_cards = []
        for ps in pstrat:
            phase_cls = "phase-1" if ps.get("phase", "").startswith("1") or "稳" in ps.get("title", "") else "phase-2"
            items_html = ""
            done_list = ps.get("done", [])
            items = ps.get("items", [])
            for i, item in enumerate(items):
                is_done = i < len(done_list) and done_list[i]
                cls = ' class="done"' if is_done else ""
                items_html += '            <li{}>{}</li>\n'.format(cls, esc_html(str(item)))
            phase_html = (
                '        <div class="phase {}">\n'
                '          <h4>{}</h4>\n'
                '          <ul class="advice-list">\n'
                '{}          </ul>\n'
                '        </div>'
            ).format(phase_cls, esc_html(str(ps.get("title", ""))), items_html)
            phase_cards.append(phase_html)
        section_html = (
            '      <section>\n'
            '        <h2>个性化策略建议</h2>\n'
            '{}\n'
            '      </section>'
        ).format("\n".join(phase_cards))
        profile_sections.append(section_html)

    profile_html = "\n".join(profile_sections)

    # ── 组装策略板块（有 profile 用个性化策略，否则用通用）──
    if pstrat:
        # profile 有策略时，通用策略板块隐藏
        strategy_html = ""

    # ── 个性化风险提示 ──
    risk_items = [
        "<strong>1. 健康减重速度：</strong>建议每周减重 0.5–1.0 kg，过快减重可能导致肌肉流失和代谢下降。",
        "<strong>2. 均衡营养：</strong>减重期间不要过度限制某一类营养素，保证碳水、蛋白质、脂肪合理配比。",
    ]
    # 甲减
    if medical.get("hypothyroidism"):
        risk_items.append(
            "<strong>3. 甲减用药监测：</strong>甲状腺功能直接影响代谢效率，建议定期复查甲功，确认药物剂量是否需要调整。"
        )
    # 平台期
    wh = profile.get("weight_history", {})
    if wh and wh.get("trend_note") and "平台" in wh.get("trend_note", ""):
        risk_items.append(
            "<strong>{}. 平台期应对：</strong>您已成功突破过平台期。如再次遇到（连续 2 周体重不变），"
            "优先调整蛋白质比例和运动结构，而非进一步削减热量。".format(len(risk_items) + 1)
        )
    # 情绪管理
    if behaviors.get("binge_note"):
        risk_items.append(
            "<strong>{}. 情绪健康：</strong>如果暴碳-自责循环持续恶化，建议寻求专业心理咨询支持，不要独自硬扛。".format(len(risk_items) + 1)
        )
    # 就医指引（始终保留）
    risk_items.append(
        "<strong>{}. 就医指引：</strong>如有慢性疾病、BMI ≥ 32、正在服用影响体重的药物，请咨询医生后再开始。".format(len(risk_items) + 1)
    )
    risk_html = "<br><br>\n            ".join(risk_items)

    # BMI 文案
    # BMI 分级与 classify 的 bmi_note 阈值保持一致（中国成人标准）
    if not bmi:
        bmi_label = "未提供"
    else:
        _bmi_grade = "偏瘦" if bmi < 18.5 else "正常" if bmi < 24 else "超重" if bmi < 28 else "肥胖"
        bmi_label = "{:.1f}（{}）".format(bmi, _bmi_grade)

    # 主分型 verdict 配色
    verdict_colors = {
        "emotion": ("#fef2f2", "#fff7ed", "#fecaca", "#dc2626"),
        "brain": ("#fffbeb", "#fef3c7", "#fde68a", "#d97706"),
        "gut": ("#f0fdf4", "#dcfce7", "#bbf7d0", "#16a34a"),
        "metabolism": ("#eef2ff", "#e0e7ff", "#c7d2fe", "#6366f1"),
    }
    vc_bg1, vc_bg2, vc_border, vc_text = verdict_colors.get(
        primary, ("#f0fdf4", "#dcfce7", "#bbf7d0", "#16a34a")
    )

    # BMI 分析段
    bmi_section = ""
    if bmi_note:
        bmi_section = (
            '<section><h2>BMI 分析</h2>'
            '<div class="bmi-note">{}</div></section>'
        ).format(bmi_note)

    # 性别/年龄
    gender_age = ""
    if gender and age:
        gender_age = "{} / {}".format(gender, age)
    elif gender:
        gender_age = gender
    elif age:
        gender_age = age
    if not gender_age:
        gender_age = "—"

    esc = esc_html
    html = HTML_TEMPLATE.format(
        patient_name=esc(str(patient_name)) if patient_name else "—",
        gender_age=esc(gender_age),
        bmi_label=bmi_label,
        today=today,
        vc_bg1=vc_bg1, vc_bg2=vc_bg2, vc_border=vc_border, vc_text=vc_text,
        p_icon=p_info["icon"],
        verdict_title=verdict_title,
        p_desc=primary_descs.get(primary, ""),
        p_score=p_score,
        p_label=p_label,
        score_rows=score_rows_html,
        radar_svg=radar_svg,
        interp_html=interp_html,
        strategy_html=strategy_html,
        profile_html=profile_html,
        bmi_section=bmi_section,
        risk_html=risk_html,
    )
    return html


# ──────────────────────────────────────────────
# HTML 模板（claude-design 风格）
# ──────────────────────────────────────────────

HTML_TEMPLATE = '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>梅奥减重分型报告 · {patient_name}</title>
<style>
  :root {{
    --paper: #ffffff;
    --bg: #f4f5f7;
    --ink: #15171a;
    --muted: #6b7280;
    --line: #e5e7eb;
    --accent: #0d9488;
    --accent-soft: #ccfbf1;
    --danger: #dc2626;
    --warn: #d97706;
    --ok: #16a34a;
    --radius: 10px;
    --shadow-sm: 0 1px 2px rgba(0,0,0,.04);
    --shadow: 0 4px 24px rgba(0,0,0,.06);
    --mono: 'SF Mono', 'Cascadia Code', Consolas, monospace;
  }}
  @media print {{
    body {{ background: white !important; }}
    .no-print {{ display: none !important; }}
    .card, .paper {{ box-shadow: none !important; }}
    .wrap {{ padding: 0 !important; max-width: none !important; }}
    .paper {{ border-radius: 0 !important; }}
    .footer {{ background: white !important; }}
    /* 防止卡片/section 跨页断裂 */
    .card, .verdict, .score-row, section {{ break-inside: avoid; page-break-inside: avoid; }}
    /* 强制保留背景色（仅数据可视化元素） */
    .verdict, .score-bar, .tag-high, .tag-mid, .tag-low, .bmi-note {{
      -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
    }}
    @page {{ margin: 12mm; }}
  }}
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    background: var(--bg);
    color: var(--ink);
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }}
  .wrap {{ max-width: 840px; margin: 0 auto; padding: 40px 20px 80px; }}
  .paper {{
    background: var(--paper);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    overflow: hidden;
  }}
  .hero {{ padding: 36px 40px 28px; border-bottom: 1px solid var(--line); }}
  .hero-label {{
    font-size: 12px; letter-spacing: 2px; text-transform: uppercase;
    color: var(--accent); font-weight: 600;
  }}
  .hero h1 {{ font-size: 26px; font-weight: 700; margin-top: 6px; letter-spacing: -.3px; }}
  .hero-sub {{ color: var(--muted); font-size: 14px; margin-top: 4px; }}
  .hero-meta {{ display: flex; gap: 28px; margin-top: 18px; flex-wrap: wrap; }}
  .hero-meta div {{ font-size: 13px; }}
  .hero-meta dt {{
    color: var(--muted); font-size: 11px;
    text-transform: uppercase; letter-spacing: 1px;
  }}
  .hero-meta dd {{ font-weight: 600; margin-top: 2px; }}
  .body {{ padding: 32px 40px 36px; }}
  section {{ margin-bottom: 36px; }}
  section:last-child {{ margin-bottom: 0; }}
  h2 {{
    font-size: 16px; font-weight: 700; margin-bottom: 16px;
    display: flex; align-items: center; gap: 8px;
  }}
  h2::before {{
    content: ''; width: 3px; height: 16px;
    background: var(--accent); border-radius: 2px;
  }}
  p {{ font-size: 14px; color: #374151; }}
  .verdict {{
    background: linear-gradient(135deg, {vc_bg1} 0%, {vc_bg2} 100%);
    border: 1px solid {vc_border};
    border-radius: var(--radius);
    padding: 24px 28px;
    display: flex; align-items: center; gap: 20px;
  }}
  .verdict-icon {{ font-size: 40px; line-height: 1; flex-shrink: 0; }}
  .verdict-text h3 {{ font-size: 20px; font-weight: 700; }}
  .verdict-text p {{ font-size: 13px; color: var(--muted); margin-top: 4px; }}
  .verdict-score {{ margin-left: auto; text-align: right; flex-shrink: 0; }}
  .verdict-score b {{
    font-size: 32px; font-family: var(--mono);
    color: {vc_text}; font-weight: 700;
  }}
  .verdict-score span {{ font-size: 12px; color: var(--muted); display: block; }}
  .score-row {{
    display: flex; align-items: center; gap: 14px;
    padding: 10px 0; border-bottom: 1px solid var(--line);
  }}
  .score-row:last-child {{ border-bottom: none; }}
  .score-label {{ width: 120px; font-size: 13px; font-weight: 500; flex-shrink: 0; }}
  .score-bar-wrap {{
    flex: 1; height: 8px; background: var(--line);
    border-radius: 4px; overflow: hidden;
  }}
  .score-bar {{ height: 100%; border-radius: 4px; transition: width .6s ease; }}
  .score-value {{
    font-family: var(--mono); font-size: 13px; font-weight: 600;
    width: 56px; text-align: right; flex-shrink: 0;
  }}
  .card {{
    background: #fafbfc; border: 1px solid var(--line);
    border-radius: var(--radius); padding: 20px; margin-bottom: 12px;
  }}
  .card-head {{
    display: flex; align-items: center; gap: 8px;
    margin-bottom: 8px; font-weight: 600; font-size: 14px;
  }}
  .card-head .tag {{
    font-size: 11px; padding: 2px 8px; border-radius: 4px;
    font-weight: 600; margin-left: auto;
  }}
  .tag-high {{ background: #fef2f2; color: var(--danger); }}
  .tag-mid  {{ background: #fffbeb; color: var(--warn); }}
  .tag-low  {{ background: #f0fdf4; color: var(--ok); }}
  .sci-note {{ font-size: 11px; color: var(--accent); border-top: 1px dashed var(--line); padding-top: 8px; margin-top: 8px; font-family: var(--mono); }}
  .personal-note {{ font-size: 13px; color: #92400e; background: #fffbeb; padding: 10px 14px; border-radius: 6px; margin-top: 8px; }}
  .advice-list {{ list-style: none; padding: 0; }}
  .advice-list li {{
    font-size: 13px; padding: 8px 0; padding-left: 24px;
    position: relative; border-bottom: 1px dashed var(--line);
  }}
  .advice-list li:last-child {{ border: none; }}
  .advice-list li::before {{
    content: '→'; position: absolute; left: 0;
    color: var(--accent); font-weight: 700;
  }}
  .footer {{
    padding: 24px 40px; background: #fafbfc;
    border-top: 1px solid var(--line);
  }}
  .footer p {{ font-size: 12px; color: var(--muted); margin-bottom: 4px; }}
  .radar-wrap {{ display: flex; justify-content: center; padding: 10px 0; }}
  .bmi-note {{
    padding: 14px 18px; background: var(--accent-soft);
    border-radius: 8px; font-size: 13px; color: #115e59;
  }}
  .data-row {{ display: flex; justify-content: space-between; align-items: baseline; padding: 6px 0; border-bottom: 1px solid var(--line); }}
  .data-row:last-child {{ border: none; }}
  .data-row .label {{ font-size: 13px; color: var(--muted); }}
  .data-row .value {{ font-family: var(--mono); font-size: 14px; font-weight: 600; }}
  .data-row .value.warn {{ color: var(--warn); }}
  .data-row .value.danger {{ color: var(--danger); }}
  .progress-row {{ margin-bottom: 16px; }}
  .progress-label {{ display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 6px; }}
  .progress-track {{ height: 10px; background: var(--line); border-radius: 5px; overflow: hidden; position: relative; }}
  .progress-bar {{ height: 100%; border-radius: 5px; }}
  .phase {{ padding: 16px 20px; border-radius: 8px; margin-bottom: 12px; }}
  .phase-1 {{ background: #f0fdf4; border-left: 3px solid var(--ok); }}
  .phase-2 {{ background: #fffbeb; border-left: 3px solid var(--warn); }}
  .phase h4 {{ font-size: 14px; font-weight: 700; margin-bottom: 6px; }}
  .advice-list li.done {{ color: var(--muted); }}
  .advice-list li.done::before {{ content: '✓'; color: var(--ok); }}
  .note-callout {{ padding: 14px 18px; background: #fffbeb; border-left: 3px solid var(--warn); border-radius: 0 8px 8px 0; font-size: 13px; color: #78350f; margin-top: 12px; }}
  h2 .badge {{ font-size: 11px; color: var(--muted); font-weight: 400; margin-left: auto; }}
</style>
</head>
<body>
<div class="wrap no-print" style="padding:20px;text-align:center;">
  <button onclick="window.print()" style="padding:8px 20px;border:1px solid var(--line);border-radius:6px;background:white;cursor:pointer;font-size:13px;">🖨 打印 / 导出PDF</button>
</div>
<div class="wrap">
  <div class="paper">
    <div class="hero">
      <div class="hero-label">Mayo Clinic Obesity Phenotyping</div>
      <h1>梅奥减重分型报告</h1>
      <p class="hero-sub">基于胃肠与心理特征的量化分型评估</p>
      <dl class="hero-meta">
        <div><dt>患者</dt><dd>{patient_name}</dd></div>
        <div><dt>性别 / 年龄</dt><dd>{gender_age}</dd></div>
        <div><dt>BMI</dt><dd>{bmi_label}</dd></div>
        <div><dt>评估日期</dt><dd>{today}</dd></div>
      </dl>
    </div>
    <div class="body">
{profile_html}
      <section>
        <h2>分型判定结果</h2>
        <div class="verdict">
          <div class="verdict-icon">{p_icon}</div>
          <div class="verdict-text">
            <h3>{verdict_title}</h3>
            <p>{p_desc}</p>
          </div>
          <div class="verdict-score">
            <b>{p_score}</b>
            <span>/ 25 · {p_label}</span>
          </div>
        </div>
      </section>
      <section>
        <h2>各维度评分</h2>
{score_rows}
      </section>
      <section>
        <h2>维度分布图</h2>
        <div class="radar-wrap">
          {radar_svg}
        </div>
      </section>
      <section>
        <h2>分型详细解读</h2>
{interp_html}
      </section>
      <section>
        <h2>个性化策略建议</h2>
{strategy_html}
      </section>
      <section>
        <h2>通用建议</h2>
        <ul class="advice-list">
          <li>每日饮水 1.5–2.0 L（约 8 杯水）</li>
          <li>蔬菜摄入每日 ≥ 500g，深色蔬菜占一半</li>
          <li>每周 ≥ 150 分钟中等强度有氧运动</li>
          <li>每周称重 1 次，每月测量腰围</li>
        </ul>
      </section>
      {bmi_section}
      <section>
        <h2>风险提示</h2>
        <div class="card" style="border-color:#fecaca;background:#fef9f9;">
          <p style="font-size:13px;">
            {risk_html}
          </p>
        </div>
      </section>
    </div>
    <div class="footer">
      <p><strong>参考来源</strong></p>
      <p>1. <strong>奠基性研究</strong>：Acosta A, Camilleri M, Shin A, et al. Quantitative gastrointestinal and psychological traits associated with obesity and response to weight-loss therapy. <em>Gastroenterology</em>. 2015;148(3):537-546.e4.</p>
      <p>2. <strong>表型选药验证</strong>：Acosta A, et al. Selection of Antiobesity Medications Based on Phenotypes Enhances Weight Loss. <em>Obesity</em>. 2021;29(4):602-609.</p>
      <p>3. <strong>表型定制干预验证</strong>：Acosta A, et al. Phenotype tailored lifestyle intervention on weight loss and cardiometabolic risk factors. <em>EClinicalMedicine</em>. 2023;59:101953.</p>
      <p>4. 中国居民膳食指南 (2022). 中国营养学会编著，人民卫生出版社.</p>
      <p style="margin-top:8px;color:#9ca3af;">⚠️ 本报告基于上述文献的通用评估框架 + 自评问卷生成，仅供辅助参考。本工具是行为表型筛查，不等同于论文中的客观生理测量（胃排空、激素水平等）。不构成临床诊断或治疗方案。</p>
    </div>
  </div>
</div>
</body>
</html>'''


# ──────────────────────────────────────────────
# Edge / PDF
# ──────────────────────────────────────────────

def find_edge() -> Optional[str]:
    """查找 Microsoft Edge 可执行文件路径"""
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    try:
        result = subprocess.run(["where", "msedge"], capture_output=True, text=True, timeout=5)
        if result.returncode == 0:
            path = result.stdout.strip().split("\n")[0].strip()
            if path:
                return path
    except Exception:
        pass
    return None


def html_to_pdf(html_path: str, pdf_path: str, edge_path: Optional[str] = None) -> bool:
    """使用 Edge Headless 将 HTML 转换为 PDF"""
    if not edge_path:
        edge_path = find_edge()
    if not edge_path:
        print("❌ 未找到 Microsoft Edge，无法生成 PDF。")
        print("   已保留 HTML 文件，您可以手动打印为 PDF。")
        return False

    html_abs = os.path.abspath(html_path)
    pdf_abs = os.path.abspath(pdf_path)

    cmd = [
        edge_path, "--headless", "--disable-gpu",
        "--no-first-run", "--no-default-browser-check",
        "--no-pdf-header-footer",
        "--print-to-pdf={}".format(pdf_abs), html_abs,
    ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if result.returncode == 0 and os.path.isfile(pdf_abs):
            size_kb = os.path.getsize(pdf_abs) / 1024
            print("✅ PDF 生成成功: {} ({:.0f} KB)".format(pdf_abs, size_kb))
            return True
        else:
            print("⚠️ Edge 返回异常 (exit={})".format(result.returncode))
            if result.stderr:
                print("   stderr: " + result.stderr[:300])
            return False
    except subprocess.TimeoutExpired:
        print("⏱️ PDF 生成超时 (30s)")
        return False
    except Exception as e:
        print("❌ PDF 生成失败: " + str(e))
        return False


# ──────────────────────────────────────────────
# 入口
# ──────────────────────────────────────────────

def main():
    # Windows 默认 GBK 控制台遇 emoji 会 UnicodeEncodeError，改为替换不可编码字符
    for _s in (sys.stdout, sys.stderr):
        try:
            _s.reconfigure(errors="replace")
        except Exception:
            pass

    import argparse

    parser = argparse.ArgumentParser(description="🏥 梅奥减重分型报告生成器")
    input_group = parser.add_mutually_exclusive_group()
    input_group.add_argument("--json", type=str, help="判型结果 JSON 文件路径")
    input_group.add_argument("--interactive", action="store_true", help="交互式问卷模式")
    input_group.add_argument("--demo", action="store_true", help="使用演示数据生成报告")

    parser.add_argument("--name", type=str, default="", help="患者姓名")
    parser.add_argument("--gender", type=str, default="", help="性别")
    parser.add_argument("--age", type=str, default="", help="年龄")
    parser.add_argument("--bmi", type=float, default=None, help="BMI 值")
    parser.add_argument("-o", "--output", type=str, default=None, help="输出路径前缀")
    parser.add_argument("--no-pdf", action="store_true", help="仅生成 HTML，不转 PDF")
    parser.add_argument("--open", action="store_true", help="生成后打开 HTML")
    parser.add_argument("--profile", type=str, default=None,
                        help="患者档案 JSON 文件路径（Phase 2 个性化数据，可选）")

    args = parser.parse_args()

    # 读取患者档案（可选）
    profile = None
    if args.profile:
        with open(args.profile, "r", encoding="utf-8") as f:
            profile = json.load(f)
        print("📋 已加载患者档案: " + args.profile)

    result = None
    if args.demo:
        scores = {"brain": 21, "gut": 18, "emotion": 9, "metabolism": 11}
        result = classify(scores, bmi=args.bmi or 27.3)
        if args.bmi:
            result = auto_adjust_with_bmi(result, args.bmi)
        args.name = args.name or "演示用户"
    elif args.json:
        with open(args.json, "r", encoding="utf-8") as f:
            scores = json.load(f)
        result = classify(scores, bmi=args.bmi)
        result = auto_adjust_with_bmi(result, args.bmi)
    elif args.interactive:
        result = run_interactive(bmi=args.bmi)

    if not result:
        parser.print_help()
        print("\n❌ 请指定输入方式: --json, --interactive 或 --demo")
        sys.exit(1)

    output_prefix = args.output or "梅奥减重分型报告"

    html = generate_html(result, patient_name=args.name, gender=args.gender, age=args.age, profile=profile)
    html_path = output_prefix + ".html"
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(html)
    print("📄 HTML 报告已保存: " + os.path.abspath(html_path))

    if not args.no_pdf:
        pdf_path = output_prefix + ".pdf"
        html_to_pdf(html_path, pdf_path)

    if args.open:
        webbrowser.open("file:///" + os.path.abspath(html_path))


if __name__ == "__main__":
    main()

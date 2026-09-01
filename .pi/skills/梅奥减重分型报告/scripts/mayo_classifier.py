#!/usr/bin/env python3
"""
梅奥减重分型 · 通用判型算法
================================
基于梅奥诊所公开发表的减重表型评估框架 (Mayo Clinic Obesity Phenotyping),
结合中国居民膳食指南 (2022) 制定的通用参考性分类工具。

⚠️ 声明：本工具仅供辅助参考，不构成临床诊断。
   如有减重需求，请咨询专业医生或营养师。

核心文献：
  Acosta A, Camilleri M, Shin A, et al. Quantitative gastrointestinal and 
  psychological traits associated with obesity and response to weight-loss 
  therapy. Gastroenterology. 2015;148(3):537-546.e4.
  doi:10.1053/j.gastro.2014.11.020

作者：Andres Acosta, Michael Camilleri（梅奥诊所胃肠病与肝病科）
"""

import json
import sys
from datetime import datetime
from typing import Dict, List, Optional

# ──────────────────────────────────────────────
# 分型元信息
# ──────────────────────────────────────────────

TYPE_INFO = {
    "brain": {"name": "大脑驱动型", "en": "Hungry Brain", "icon": "🧠"},
    "gut": {"name": "肠道驱动型", "en": "Hungry Gut", "icon": "🫀"},
    "emotion": {"name": "情绪进食型", "en": "Emotional Eating", "icon": "😢"},
    "metabolism": {"name": "代谢缓慢型", "en": "Slow Metabolism", "icon": "🐢"},
}

TYPE_COLORS = {
    "brain": {"primary": "#F59E0B", "light": "#FDE68A", "bg": "#FFFBEB"},
    "gut": {"primary": "#10B981", "light": "#A7F3D0", "bg": "#ECFDF5"},
    "emotion": {"primary": "#EF4444", "light": "#FECACA", "bg": "#FEF2F2"},
    "metabolism": {"primary": "#6366F1", "light": "#C7D2FE", "bg": "#EEF2FF"},
}


# ──────────────────────────────────────────────
# 问卷题库
# ──────────────────────────────────────────────

QUESTIONS = [
    # ===== 大脑驱动型 (brain) =====
    {
        "key": "brain",
        "text": "即使刚吃完饭，看到美食图片或闻到香味还是会立刻想吃。",
    },
    {
        "key": "brain",
        "text": "一旦开始吃就很难停下来，常常吃到撑才意识到。",
    },
    {
        "key": "brain",
        "text": "对高热量食物（炸鸡、奶茶、蛋糕）有强烈渴望，难以抗拒。",
    },
    {
        "key": "brain",
        "text": "进食速度快，通常 10-15 分钟就能吃完一餐。",
    },
    {
        "key": "brain",
        "text": "吃饭时会分心（刷手机、看剧），导致不知不觉吃多。",
    },
    # ===== 肠道驱动型 (gut) =====
    {
        "key": "gut",
        "text": "饭后 1-2 小时就会感到明显饥饿，需要加餐。",
    },
    {
        "key": "gut",
        "text": "饿的时候我的胃会发出明显的响声或感到\u201c空\u201d得不舒服。",
    },
    {
        "key": "gut",
        "text": "早餐吃得再多，上午 10-11 点也会饿。",
    },
    {
        "key": "gut",
        "text": "吃同样多的食物，比别人饿得更快。",
    },
    {
        "key": "gut",
        "text": "经常感到腹胀或消化不良，但食欲依然旺盛。",
    },
    # ===== 情绪进食型 (emotion) =====
    {
        "key": "emotion",
        "text": "压力大、焦虑或情绪低落时会特别想吃东西。",
    },
    {
        "key": "emotion",
        "text": "无聊时即使没有饥饿感也会找零食吃。",
    },
    {
        "key": "emotion",
        "text": "吃完后会有内疚感，但下次情绪不好时还是会吃。",
    },
    {
        "key": "emotion",
        "text": "情绪波动时，特别想吃甜食或油炸食品。",
    },
    {
        "key": "emotion",
        "text": "感到孤独或需要安慰时，食物是我的首选。",
    },
    # ===== 代谢缓慢型 (metabolism) =====
    {
        "key": "metabolism",
        "text": "即使吃得不多，体重也很难下降。",
    },
    {
        "key": "metabolism",
        "text": "容易感到疲劳，日常活动量比别人少。",
    },
    {
        "key": "metabolism",
        "text": "曾经节食减重，但恢复正常饮食后体重迅速反弹。",
    },
    {
        "key": "metabolism",
        "text": "家族中有多人存在体重问题或代谢相关疾病。",
    },
    {
        "key": "metabolism",
        "text": "手脚容易冰凉，对温度变化敏感。",
    },
]


# ──────────────────────────────────────────────
# 判型核心逻辑
# ──────────────────────────────────────────────

def classify(scores: Dict[str, int], bmi: Optional[float] = None) -> Dict:
    """
    根据 4 个维度得分判定分型。

    scores: {"brain": int, "gut": int, "emotion": int, "metabolism": int}
    bmi: 可选，用于附加提示

    返回: {"type": "single" | "mixed", "primary": str, "secondary": str | None,
           "details": {...}, "raw_scores": scores, "bmi": bmi, "bmi_note": str | None}
    """
    # 等级判定
    def level(score: int) -> str:
        if score >= 18:
            return "high"
        elif score >= 14:
            return "moderate"
        return "low"

    all_keys = ["brain", "gut", "emotion", "metabolism"]

    # 入参校验：四个维度必须齐全且为 5-25 的整数（每维 5 题、每题 1-5 分）。
    # 多余维度会被后续排序误当主型，缺失维度会触发 KeyError/IndexError——都在源头拒绝。
    missing = [k for k in all_keys if k not in scores]
    if missing:
        raise ValueError("评分缺少维度：{}（需要 brain/gut/emotion/metabolism 四项俱全）".format("、".join(missing)))
    extra = [k for k in scores if k not in all_keys]
    if extra:
        raise ValueError("出现未知维度：{}（只允许 brain/gut/emotion/metabolism）".format("、".join(map(str, extra))))
    for k in all_keys:
        v = scores[k]
        if not isinstance(v, int) or isinstance(v, bool):
            raise ValueError("维度 {} 的评分须为整数，收到 {!r}".format(k, v))
        if not 5 <= v <= 25:
            raise ValueError("维度 {} 的评分须在 5-25 之间（每维 5 题、每题 1-5 分），收到 {}".format(k, v))

    details = {}
    for key in all_keys:
        if key in scores:
            details[key] = {
                "total": scores[key],
                "level": level(scores[key]),
                "name": TYPE_INFO[key]["name"],
                "icon": TYPE_INFO[key]["icon"],
                "en": TYPE_INFO[key]["en"],
            }

    # 排序找最高和次高
    sorted_scores = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    primary_key, primary_score = sorted_scores[0]
    secondary_key, secondary_score = sorted_scores[1]

    gap = primary_score - secondary_score

    # 混合型判定：差距 < 4 且两者均 >= 14
    if gap < 4 and secondary_score >= 14:
        result_type = "mixed"
        secondary = secondary_key
    else:
        result_type = "single"
        secondary = None

    # BMI 提示
    bmi_note = None
    if bmi is not None:
        if bmi < 18.5:
            bmi_note = f"您的 BMI 为 {bmi:.1f}，属于偏瘦范围。建议关注营养均衡，避免过度减重。"
        elif 18.5 <= bmi < 24:
            bmi_note = f"您的 BMI 为 {bmi:.1f}，处于正常范围。建议以维持健康体重为目标。"
        elif 24 <= bmi < 28:
            bmi_note = f"您的 BMI 为 {bmi:.1f}，处于超重范围。建议结合分型结果制定减重计划。"
        else:
            bmi_note = f"您的 BMI 为 {bmi:.1f}，属于肥胖范围。建议咨询医生制定综合减重方案。"

    return {
        "type": result_type,
        "primary": primary_key,
        "secondary": secondary,
        "details": details,
        "raw_scores": scores,
        "bmi": bmi,
        "bmi_note": bmi_note,
    }


def auto_adjust_with_bmi(result: Dict, bmi: Optional[float] = None) -> Dict:
    """
    根据 BMI 自动调整判型结果（如果 BMI 很高但代谢分型分数不高，给予提示）。
    """
    if bmi is None:
        return result

    # 如果 BMI >= 28 但代谢分型分数不高，给予提示
    if bmi >= 28 and result["details"]["metabolism"]["total"] < 14:
        result["details"]["metabolism"]["note"] = (
            "虽然代谢分型得分不高，但 BMI 较高提示可能存在代谢效率偏低的情况，"
            "建议结合体检数据（如甲状腺功能、胰岛素抵抗指标）综合评估。"
        )

    return result


# ──────────────────────────────────────────────
# 交互式问卷
# ──────────────────────────────────────────────

def run_interactive(bmi: Optional[float] = None) -> Dict:
    """命令行交互式问卷。"""
    print("=" * 50)
    print("🏥 梅奥减重分型评估问卷")
    print("=" * 50)
    print("请根据您的实际情况，为每道题打分：")
    print("  1 = 完全不符合    2 = 很少符合    3 = 有时符合")
    print("  4 = 经常符合      5 = 完全符合")
    print("=" * 50)

    scores = {"brain": 0, "gut": 0, "emotion": 0, "metabolism": 0}

    for i, q in enumerate(QUESTIONS, 1):
        key = q["key"]
        text = q["text"]
        while True:
            try:
                ans = input(f"\n[{i}/20] {text}\n您的评分 (1-5): ").strip()
                score = int(ans)
                if 1 <= score <= 5:
                    scores[key] += score
                    break
                else:
                    print("请输入 1-5 之间的数字。")
            except ValueError:
                print("请输入有效的数字。")

    result = classify(scores, bmi=bmi)
    result = auto_adjust_with_bmi(result, bmi=bmi)

    print("\n" + "=" * 50)
    print("📋 评估结果")
    print("=" * 50)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print("=" * 50)

    return result


# ──────────────────────────────────────────────
# Markdown 报告生成
# ──────────────────────────────────────────────

def generate_md_report(result: Dict, patient_name: str = "") -> str:
    """生成 Markdown 格式的判型报告。"""
    details = result["details"]
    primary = result["primary"]
    ptype = result["type"]
    secondary = result.get("secondary")
    bmi = result.get("bmi")
    bmi_note = result.get("bmi_note")

    today = datetime.now().strftime("%Y年%m月%d日")

    # 判定结果
    if ptype == "mixed":
        p_name = TYPE_INFO[primary]["name"]
        s_name = TYPE_INFO[secondary]["name"]
        result_text = f"**{p_name}** — 为主要分型倾向，合并 **{s_name}** 特征"
    else:
        p_name = TYPE_INFO[primary]["name"]
        result_text = f"**{p_name}** — 为主要分型倾向"

    md = [
        "# 梅奥减重分型报告",
        "",
        f"**生成日期**: {today}",
    ]
    if patient_name:
        md.append(f"**患者**: {patient_name}")
    if bmi:
        md.append(f"**BMI**: {bmi:.1f}")
    md.append("")
    md.append("---")
    md.append("")
    md.append(f"> {result_text}")
    md.append("")
    md.append(f"### 各维度评分")
    md.append("")
    md.append("| 分型 | 得分 | 等级 |")
    md.append("|------|:----:|:----:|")
    for key in ["brain", "gut", "emotion", "metabolism"]:
        d = details[key]
        lv = d["level"]
        if lv == "high":
            badge = "高度倾向"
        elif lv == "moderate":
            badge = "中度倾向"
        else:
            badge = "低度倾向"
        md.append(f"| {TYPE_INFO[key]['name']} | **{d['total']}** / 25 | {badge} |")
    md.append("")
    md.append("---")
    md.append("")
    md.append(f"## 分型详细解读")
    md.append("")

    # 详细解读
    interpretations = {
        "brain": {
            "high": "您的大脑对食物信号非常敏感，饱腹感信号传递较弱。建议采用高蛋白高纤维饮食、减慢进食速度、使用小餐具来增强饱腹感。",
            "moderate": "您有一定程度的食物渴望倾向，注意进食速度和环境控制，避免视觉和嗅觉刺激。",
            "low": "大脑驱动因素不明显，您对食物的渴望控制良好，继续保持。",
        },
        "gut": {
            "high": "您的胃肠排空较快，饥饿激素（ghrelin）水平可能偏高。建议少食多餐、增加膳食纤维、优先选择低升糖指数（GI）食物。",
            "moderate": "饱腹感维持时间偏短，建议在两餐之间安排健康加餐（坚果、酸奶、水果）。",
            "low": "肠道驱动因素不明显，饱腹感维持良好。",
        },
        "emotion": {
            "high": "情绪对您的进食行为有显著影响。建议建立情绪日记，用非进食方式（散步、冥想、听音乐）替代情绪性进食。",
            "moderate": "情绪与饮食有一定关联，建议留意压力时期的饮食模式，提前准备健康替代方案。",
            "low": "情绪进食因素不明显，您能较好地管理压力性饮食。",
        },
        "metabolism": {
            "high": "您的代谢效率可能偏慢。建议增加力量训练提升基础代谢率，保证充足睡眠（7-8小时），注意蛋白质摄入量。",
            "moderate": "代谢水平略有偏低，建议适当增加日常活动量，尤其是肌肉锻炼。",
            "low": "代谢因素不明显，基础代谢水平正常。",
        },
    }

    for key in ["brain", "gut", "emotion", "metabolism"]:
        d = details[key]
        itp = interpretations[key][d["level"]]
        md.append(f"### {TYPE_INFO[key]['name']}")
        md.append("")
        md.append(f"{itp}")
        md.append("")

    if bmi_note:
        md.append("---")
        md.append("")
        md.append(f"## BMI 分析")
        md.append("")
        md.append(f"{bmi_note}")
        md.append("")

    # 策略建议
    md.append("---")
    md.append("")
    md.append(f"## 个性化策略建议")
    md.append("")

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
            "每周 2-3 次力量训练增加肌肉量",
            "保证每晚 7-8 小时高质量睡眠",
            "每餐摄入足量蛋白质（体重 kg × 1.2-1.5g）",
            "每日步数目标 8000 步以上",
        ],
    }

    for key, items in strategies.items():
        d = details[key]
        if d["level"] != "low":
            md.append(f"### {d['name']} 建议")
            for item in items:
                md.append(f"- {item}")
            md.append("")

    md.append("### 通用建议")
    md.append("")
    md.append("- **每日饮水**：1.5-2.0 L（约 8 杯水）")
    md.append("- **蔬菜摄入**：每日 ≥ 500g，深色蔬菜占一半")
    md.append("- **身体活动**：每周 ≥ 150 分钟中等强度有氧运动")
    md.append("- **监测频率**：每周称重 1 次，每月测量腰围")
    md.append("- **记录工具**：使用饮食记录 App 辅助追踪")
    md.append("")

    # 风险提示
    md.append("---")
    md.append("")
    md.append(f"## 风险提示")
    md.append("")
    md.append(
        "1. **健康减重速度**：建议每周减重 0.5-1.0 kg，"
        "过快减重可能导致肌肉流失和代谢下降。"
    )
    md.append("")
    md.append(
        "2. **均衡营养**：减重期间不要过度限制某一类营养素，"
        "保证碳水化合物、蛋白质、脂肪合理配比。"
    )
    md.append("")
    md.append(
        "3. **就医指引**：如有以下情况请咨询医生后再开始减重计划："
        "患有慢性疾病（糖尿病、高血压、甲状腺疾病等）、BMI ≥ 32、"
        "正在服用可能影响体重的药物。"
    )
    md.append("")
    md.append(
        "4. **心理防线**：减重是一个长期过程，偶尔\u201c破戒\u201d不必自责，"
        "坚持大方向才是关键。",
    )

    # 参考来源
    report_id = datetime.now().strftime("%Y%m%d%H%M%S")
    md.append(
        "---\n\n"
        "## 参考来源\n\n"
        "- **梅奥减重分型法**: Acosta A, Camilleri M, Shin A, et al. "
        "*Quantitative gastrointestinal and psychological traits associated with obesity and response to weight-loss therapy*. "
        "**Gastroenterology**. **2015**;148(3):537-546.e4. doi:10.1053/j.gastro.2014.11.020\n"
        "- **中国居民膳食指南 (2022)**: 中国营养学会编著，人民卫生出版社。\n"
        "- **声明**: 本报告基于通用参考规则生成，仅供辅助参考，不构成临床诊断或治疗方案。"
    )

    return "\n".join(md)


# ──────────────────────────────────────────────
# CLI
# ──────────────────────────────────────────────

def main():
    import argparse

    # Windows 默认 GBK 控制台遇 emoji 会 UnicodeEncodeError，改为替换不可编码字符
    for _s in (sys.stdout, sys.stderr):
        try:
            _s.reconfigure(errors="replace")
        except Exception:
            pass


    parser = argparse.ArgumentParser(description="梅奥减重分型评估")
    parser.add_argument("--json", type=str, help="从 JSON 文件读取评分")
    parser.add_argument("--bmi", type=float, default=None, help="BMI 值")
    parser.add_argument("--report", action="store_true", help="输出 Markdown 报告")
    parser.add_argument("-o", type=str, default=None, help="输出文件路径")

    args = parser.parse_args()

    if args.json:
        with open(args.json, "r", encoding="utf-8") as f:
            scores = json.load(f)
        result = classify(scores, bmi=args.bmi)
        result = auto_adjust_with_bmi(result, bmi=args.bmi)
    else:
        result = run_interactive(bmi=args.bmi)

    if args.report:
        md = generate_md_report(result)
        out_path = args.o or f"梅奥减重分型报告_{datetime.now().strftime('%Y%m%d%H%M%S')}.md"
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(md)
        print(f"\n📄 Markdown 报告已保存: {out_path}")
    else:
        out_path = args.o or f"result_{datetime.now().strftime('%Y%m%d%H%M%S')}.json"
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        print(f"\n📄 结果已保存: {out_path}")


if __name__ == "__main__":
    main()

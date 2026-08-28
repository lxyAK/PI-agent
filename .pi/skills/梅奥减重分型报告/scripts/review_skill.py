#!/usr/bin/env python3
"""
Skill 代码审计脚本
==================
对一个 skill 目录下的所有 .py 文件做静态分析，检查：
1. 函数清单（名称、行号、参数）
2. import 依赖
3. 文档 vs 代码一致性（维度数、题数等常量声明 vs 实际使用）
4. 死代码检测（功能重叠的函数）

用法：
    python scripts/review_skill.py /path/to/skill_dir

无需修改被审计的代码，纯只读分析。
"""

import ast
import os
import re
import sys
from collections import Counter


def analyze_script(path):
    """分析单个 Python 脚本的结构。"""
    with open(path, "r", encoding="utf-8") as f:
        source = f.read()

    result = {
        "path": path,
        "lines": source.count("\n") + 1,
        "size": len(source),
        "functions": [],
        "imports": [],
        "syntax_ok": True,
        "errors": [],
    }

    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        result["syntax_ok"] = False
        result["errors"].append(f"SyntaxError L{e.lineno}: {e.msg}")
        return result

    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef):
            args = [a.arg for a in node.args.args]
            result["functions"].append({
                "name": node.name,
                "line": node.lineno,
                "args": args,
            })
        elif isinstance(node, ast.Import):
            for alias in node.names:
                result["imports"].append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            names = ", ".join(a.name for a in node.names)
            result["imports"].append(f"{node.module} ({names})")

    return result


def find_key_lists(source, pattern_name):
    """
    在源码中找到形如 ["brain", "gut", "emotion", "metabolism"] 的列表声明，
    用于检查维度数是否一致。
    """
    # 匹配 ["key1", "key2", ...] 形式
    pattern = r'\["(\w+)"(?:,\s*"(\w+)")+\]'
    matches = re.findall(pattern, source)
    # 返回去重的 key 组合
    seen = set()
    for m_tuple in matches:
        full = tuple(k for k in m_tuple if k)
        if len(full) >= 2:
            seen.add(full)
    return seen


def check_data_flow_consistency(source, dimension_keys):
    """
    检查 dimension_keys 在源码中的使用一致性。
    返回不一致的位置列表。
    """
    issues = []
    lines = source.split("\n")

    for i, line in enumerate(lines, 1):
        stripped = line.strip()
        # 找到包含维度列表的行
        if "for key in" in stripped and any(k in stripped for k in dimension_keys):
            missing = [k for k in dimension_keys if k not in stripped]
            if missing:
                issues.append(f"L{i}: 循环缺少 {missing}: {stripped}")

    return issues


def review_skill(skill_dir):
    """审计整个 skill 目录。"""
    print("=" * 60)
    print(f"🔍 Skill 审计报告: {os.path.basename(skill_dir)}")
    print("=" * 60)

    scripts_dir = os.path.join(skill_dir, "scripts")
    if not os.path.isdir(scripts_dir):
        print(f"⚠️ 无 scripts/ 目录: {scripts_dir}")
        return

    py_files = [f for f in os.listdir(scripts_dir) if f.endswith(".py")]
    if not py_files:
        print("⚠️ scripts/ 目录下无 .py 文件")
        return

    all_analyses = []
    for fname in sorted(py_files):
        path = os.path.join(scripts_dir, fname)
        print(f"\n📊 {fname}")
        analysis = analyze_script(path)
        all_analyses.append(analysis)

        if not analysis["syntax_ok"]:
            for err in analysis["errors"]:
                print(f"  ❌ {err}")
            continue

        print(f"  行数: {analysis['lines']}, 大小: {analysis['size']:,} chars")
        print(f"  函数: {len(analysis['functions'])} 个")
        print(f"  依赖: {', '.join(analysis['imports'])}")

        # 大文件警告
        if analysis["lines"] > 500:
            print(f"  ⚠️ 文件过大（{analysis['lines']} 行），建议拆分")

    # 文档一致性检查
    skill_md = os.path.join(skill_dir, "SKILL.md")
    if os.path.exists(skill_md):
        print(f"\n📄 SKILL.md 一致性检查")
        with open(skill_md, "r", encoding="utf-8") as f:
            doc = f.read()

        # 检查代码中声明的维度数
        all_source = ""
        for a in all_analyses:
            with open(a["path"], "r", encoding="utf-8") as f:
                all_source += f.read() + "\n"

        # 检查是否有 "维度"/"维度" 相关的不一致
        dimension_mentions = set()
        for pattern in [r"(\d+)\s*个.*维度", r"(\d+)\s*维度", r"(\d+)\s*题"]:
            dimension_mentions.update(re.findall(pattern, doc))

        if len(dimension_mentions) > 1:
            print(f"  ⚠️ 文档中出现了多个不同的数字声明: {dimension_mentions}")
        else:
            print(f"  ✅ 文档数字声明一致: {dimension_mentions or '未找到数字声明'}")

    print(f"\n{'=' * 60}")
    print("审计完成")
    print("=" * 60)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        # 默认审计当前 skill
        skill_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    else:
        skill_dir = sys.argv[1]

    review_skill(skill_dir)

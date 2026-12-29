"""AI 出题：调用 OpenAI 兼容接口；未配置 Key 或调用失败时自动降级为演示生成。"""
import json
import re
import urllib.error
import urllib.request

from ..config import llm_env_config
from ..schemas import DEFAULT_SCORE, TYPE_LABEL, Difficulty, QuestionType


def build_prompt(kp: dict, count: int, types: list[str], ratio: dict) -> str:
    easy = round(ratio.get("easy", 30) / 100 * count) or 1
    medium = round(ratio.get("medium", 60) / 100 * count)
    hard = max(0, count - easy - medium)
    type_text = "、".join(TYPE_LABEL.get(t, t) for t in types)
    return f"""你是一位资深教学出题专家。请基于下方知识点，生成一批高质量试题。

【知识点】
名称：{kp.get('name')}
描述：{kp.get('description') or '（无）'}
掌握要求：{kp.get('master_level')}
学习目标：{kp.get('learning_objective') or '（无）'}

【出题要求】
1. 共生成 {count} 道题，题型仅限：{type_text}。
2. 难度比例：简单 {easy} 题、中等 {medium} 题、困难 {hard} 题（合计 {count} 题）。
3. 每道题必须严格绑定该知识点「{kp.get('name')}」，不得跨知识点，不得出现重复或仅改数字的雷同题。
4. 覆盖三个认知层次：记忆层（概念/定义）、分析层（原因/对比）、应用层（实际场景）。
5. 客观题须给出 options（如 ["A. ...","B. ..."]）与标准 answer；主观题 answer 为要点，analysis 含评分标准。

【输出格式】
仅返回一个 JSON 对象：
{{"questions": [{{"type": "single|multiple|judge|fill|short|case", "difficulty": "easy|medium|hard",
"question": "题干", "options": ["A. ...","B. ..."] 或 null, "answer": "标准答案",
"analysis": "解析/评分标准", "score": 数字}}]}}"""


def _demo_generate(kp: dict, count: int, types: list[str], ratio: dict) -> list[dict]:
    easy = max(1, round(ratio.get("easy", 30) / 100 * count))
    medium = round(ratio.get("medium", 60) / 100 * count)
    hard = max(0, count - easy - medium)
    difficulties: list[Difficulty] = ["easy"] * easy + ["medium"] * medium + ["hard"] * hard
    out = []
    for i in range(count):
        t: QuestionType = types[i % len(types)]
        d = difficulties[i] if i < len(difficulties) else "medium"
        if t == "judge":
            options = ["A. 正确", "B. 错误"]
        elif t in ("fill", "short", "case"):
            options = None
        else:
            options = [f"{c}. 选项{i}{c}" for c in "ABCD"]
        out.append(
            {
                "type": t,
                "difficulty": d,
                "question": f"【{kp.get('name')}】关于「{kp.get('name')}」的"
                + {"easy": "基础概念", "medium": "综合理解", "hard": "综合应用"}[d]
                + "题（演示生成，配置 LLM Key 后可生成真实题目）",
                "options": options,
                "answer": {"judge": "A", "single": "A", "multiple": "A,B"}.get(t, "（要点）"),
                "analysis": f"本题考查知识点「{kp.get('name')}」，难度"
                + {"easy": "简单", "medium": "中等", "hard": "困难"}[d]
                + "。",
                "score": DEFAULT_SCORE.get(t, 2),
            }
        )
    return out


def _parse_content(content: str) -> list[dict]:
    text = content.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.MULTILINE).strip()
    start_arr, start_obj = text.find("["), text.find("{")
    if start_arr != -1 and (start_obj == -1 or start_arr < start_obj):
        snippet = text[start_arr : text.rfind("]") + 1]
    else:
        snippet = text[start_obj : text.rfind("}") + 1]
    data = json.loads(snippet or text)
    return data if isinstance(data, list) else data.get("questions", [])


def _resolve(cfg: dict | None) -> dict:
    """合并用户配置与服务端环境变量，返回 {base_url, model, api_key, temperature, max_tokens}。"""
    env = llm_env_config()
    out = {
        "base_url": env["base_url"],
        "model": env["model"],
        "api_key": env["api_key"],
        "temperature": 0.8,
        "max_tokens": None,
    }
    if cfg and cfg.get("api_key"):
        out["base_url"] = (cfg.get("base_url") or "").rstrip("/") or out["base_url"]
        out["model"] = cfg.get("model_name") or out["model"]
        out["api_key"] = cfg["api_key"]
        out["temperature"] = float(cfg.get("temperature") if cfg.get("temperature") is not None else 0.8)
        out["max_tokens"] = cfg.get("max_tokens")
    return out


def chat_json(
    user_prompt: str,
    system: str = "你是专业教学助理，只输出符合要求的 JSON。",
    cfg: dict | None = None,
    timeout: int = 120,
) -> dict | list | None:
    """通用 JSON 对话：成功返回解析后的 JSON，失败/无 Key 返回 None。"""
    conf = _resolve(cfg)
    if not conf["api_key"]:
        return None
    payload: dict = {
        "model": conf["model"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
    }
    if conf["max_tokens"]:
        payload["max_tokens"] = int(conf["max_tokens"])
    try:
        req = urllib.request.Request(
            f"{conf['base_url']}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {conf['api_key']}"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        content = body["choices"][0]["message"]["content"]
        return _parse_content(content)
    except Exception as e:  # noqa: BLE001
        print(f"[LLM] chat_json 调用失败：{e}")
        return None


def generate(
    kp: dict,
    count: int,
    types: list[str],
    ratio: dict,
    cfg: dict | None = None,
) -> tuple[list[dict], str, bool]:
    """返回 (题目列表, 模型名, 是否演示生成)。

    cfg 为当前用户配置的模型（含明文 api_key），缺省时回退到服务端环境变量；
    两者都没有 API Key 时降级为演示生成。
    """
    env = llm_env_config()
    conf = _resolve(cfg)
    base_url, model, api_key = conf["base_url"], conf["model"], conf["api_key"]
    temperature, max_tokens = conf["temperature"], conf["max_tokens"]

    if not api_key:
        return _demo_generate(kp, count, types, ratio), "demo", True
    try:
        payload: dict = {
            "model": model,
            "messages": [
                {"role": "system", "content": "你是专业教学出题专家，只输出符合要求的 JSON。"},
                {"role": "user", "content": build_prompt(kp, count, types, ratio)},
            ],
            "temperature": temperature,
        }
        if max_tokens:
            payload["max_tokens"] = int(max_tokens)
        req = urllib.request.Request(
            f"{base_url}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
        )
        with urllib.request.urlopen(req, timeout=90) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        content = body["choices"][0]["message"]["content"]
        questions = _parse_content(content)[:count]
        if not questions:
            raise ValueError("空返回")
        return questions, model, False
    except Exception as e:  # noqa: BLE001
        print(f"[LLM] 调用失败，使用演示生成：{e}")
        return _demo_generate(kp, count, types, ratio), "demo", True

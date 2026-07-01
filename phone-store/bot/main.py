from dotenv import load_dotenv
load_dotenv()

import os
import time
import uuid
from fastapi import FastAPI, Request, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn

from intent import (
    detect_intent, _extract_search_query, _extract_price_range, _extract_brand,
    _extract_category, filter_exact_match, _extract_compare_targets,
    _is_generic_accessory_query, _is_generic_charger_query, GENERIC_CHARGER_CATEGORIES,
)
from templates import (
    handle_greeting,
    handle_check_order,
    handle_search_product,
    handle_product_detail,
    handle_price_range,
    handle_new_arrivals,
    handle_recommend_product,
    handle_check_wallet,
    handle_check_points,
    handle_validate_coupon,
    handle_flash_sale,
    handle_faq_shipping,
    handle_faq_warranty,
    handle_faq_payment,
    handle_contact_info,
    handle_return_product,
    handle_cancel_order,
    handle_goodbye,
    handle_fallback,
)
import llm as llm_client
from actions import search_products, get_orders, get_wallet, get_flash_sales, get_product_detail

BOT_MODE = os.getenv("BOT_MODE", "keyword").lower()

INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY")
if not INTERNAL_API_KEY:
    print("[WARN] INTERNAL_API_KEY chưa được cấu hình — endpoint /chat KHÔNG được xác thực service-to-service.")

app = FastAPI(title="PhoneStore Chat Bot", version="3.1.0")

ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "http://localhost:5000,http://localhost:5173").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)

class ChatRequest(BaseModel):
    text: str
    user_token: str | None = None
    session_id: str | None = None

class ChatResponse(BaseModel):
    text: str
    actions: list[dict]
    intent: str
    confidence: float

MAX_TEXT_LENGTH = 1000
RATE_LIMIT_WINDOW_SEC = 60
RATE_LIMIT_MAX_REQUESTS = 20
_rate_buckets: dict[str, list[float]] = {}

def _check_rate_limit(key: str) -> bool:
    """True nếu còn được phép gửi tiếp, False nếu đã vượt giới hạn trong window."""
    now_ts = time.time()
    cutoff = now_ts - RATE_LIMIT_WINDOW_SEC
    bucket = [t for t in _rate_buckets.get(key, []) if t >= cutoff]
    if len(bucket) >= RATE_LIMIT_MAX_REQUESTS:
        _rate_buckets[key] = bucket
        return False
    bucket.append(now_ts)
    _rate_buckets[key] = bucket
    return True

INTENT_HANDLERS = {
    "greeting":       lambda req, _: handle_greeting(),
    "contact_info":   lambda req, _: handle_contact_info(),
    "faq_shipping":   lambda req, _: handle_faq_shipping(),
    "faq_warranty":   lambda req, _: handle_faq_warranty(),
    "faq_payment":    lambda req, _: handle_faq_payment(),
    "return_product": lambda req, _: handle_return_product(),
    "cancel_order":   lambda req, _: handle_cancel_order(),
    "goodbye":        lambda req, _: handle_goodbye(),
}

ASYNC_INTENT_HANDLERS = {
    "check_order":    lambda req, ex: handle_check_order(req.user_token),
    "check_wallet":   lambda req, ex: handle_check_wallet(req.user_token),
    "check_points":   lambda req, ex: handle_check_points(req.user_token),
    "flash_sale":     lambda req, ex: handle_flash_sale(),
    "validate_coupon":lambda req, ex: handle_validate_coupon(ex.get("coupon_code"), req.user_token),
    "search_product": lambda req, ex: handle_search_product(ex.get("query") or req.text),
    "product_detail": lambda req, ex: handle_product_detail(ex.get("query") or req.text),
    "recommend_product": lambda req, ex: handle_recommend_product(ex.get("query")),
    "price_range":    lambda req, ex: handle_price_range(
        ex.get("min_price"), ex.get("max_price"), ex.get("brand")
    ),
    "new_arrivals":   lambda req, ex: handle_new_arrivals(),
}

async def handle_keyword(req: ChatRequest) -> ChatResponse:
    """Chế độ keyword matching — luôn hoạt động, không cần GPU."""
    intent, confidence, extras = detect_intent(req.text)

    if intent in INTENT_HANDLERS:
        result = INTENT_HANDLERS[intent](req, extras)
    elif intent in ASYNC_INTENT_HANDLERS:
        result = await ASYNC_INTENT_HANDLERS[intent](req, extras)
    else:
        result = handle_fallback()

    return ChatResponse(
        text=result["text"],
        actions=result.get("actions", []),
        intent=intent,
        confidence=confidence,
    )

_session_history: dict[str, list[dict]] = {}
MAX_HISTORY = 20
MAX_TRACKED_SESSIONS = 2000

_last_shown_products: dict[str, list[dict]] = {}

def _needs_live_data(text: str) -> str | None:
    """Phát hiện câu hỏi cần tra cứu dữ liệu thực từ API."""
    t = text.lower()
    if any(w in t for w in ["đơn hàng", "đơn của", "order", "đặt hàng rồi", "đơn đâu"]):
        return "orders"
    if any(w in t for w in [
        "điểm thưởng", "điểm tích lũy", "tích điểm", "tích lũy điểm",
        "đổi điểm", "bao nhiêu điểm", "hạng thành viên", "hạng hiện tại",
    ]):
        return "points"
    if any(w in t for w in ["số dư", "ví", "balance", "tiền trong ví"]):
        return "wallet"
    if any(w in t for w in [
        "mã giảm giá", "mã khuyến mãi", "mã ưu đãi", "mã code", "coupon", "voucher",
    ]):
        return "coupons"
    if any(w in t for w in [
        "flash sale", "đang sale", "khuyến mãi gì", "deal hôm nay",
        "đang giảm giá", "giảm giá", "sản phẩm giảm giá", "hàng giảm giá",
        "đang khuyến mãi",
    ]):
        return "flash_sales"
    if any(w in t for w in [
        "mới ra mắt", "vừa ra mắt", "mới về", "hàng mới", "mới nhất", "sản phẩm mới", "máy mới",
    ]):
        return "new_arrivals"
    if any(w in t for w in [
        "best seller", "bestseller", "bán chạy", "bán nhiều nhất", "nổi bật", "phổ biến",
    ]):
        return "bestsellers"
    if any(w in t for w in [
        "đánh giá cao", "đánh giá tốt nhất", "review cao", "rating cao",
        "lượt đánh giá cao", "được đánh giá cao", "đánh giá tốt",
    ]):
        return "top_rated"
    if any(w in t for w in ["tầm", "dưới", "khoảng", "triệu", "ngân sách", "giá rẻ"]):
        return "price_range"
    if any(w in t for w in [
        "iphone", "samsung", "xiaomi", "oppo", "vivo", "realme",
        "pixel", "oneplus", "nokia", "motorola",
        "tìm", "có bán", "giá bao nhiêu", "bao nhiêu tiền",
        "còn hàng", "cho xem", "muốn mua", "chi tiết", "thông số",
        "màu sắc", "màu nào", "còn màu",
        "tai nghe", "ốp lưng", "bao da", "sạc nhanh", "sạc không dây",
        "sạc dự phòng", "cáp sạc", "dây sạc", "phụ kiện", "sạc",
        "so sánh", "so sanh", "compare",
    ]):
        return "search"
    return None

def _is_compare_request(text: str) -> bool:
    """Phát hiện câu hỏi muốn so sánh nhiều sản phẩm — dùng để gắn thêm action
    trỏ tới trang /compare?ids=... khi có ≥2 sản phẩm khớp, thay vì chỉ liệt kê giá."""
    t = text.lower()
    return any(w in t for w in ["so sánh", "so sanh", "compare"])

def _format_products_detailed(data: dict | None, detail: dict | None = None) -> str:
    """Format sản phẩm với variants/tồn kho nếu có."""
    if not data:
        return ""
    products = data.get("products") or data.get("data") or []
    if not products:
        return ""

    lines = ["Sản phẩm tìm được:"]
    for i, p in enumerate(products[:4]):
        name = p.get("name", "")
        cv   = p.get("cheapestVariant") or {}
        price = (p.get("minPrice") or p.get("price") or
                 cv.get("salePrice") or cv.get("price") or 0)
        price_str = f"{int(price):,}".replace(",", ".") + "₫" if price else "Liên hệ"
        slug = p.get("slug", "")
        rating = p.get("rating", 0)
        rating_str = f" ⭐{rating:.1f}" if rating else ""
        lines.append(f"- {name}: {price_str}{rating_str} | /products/{slug}")

        if i == 0 and detail:
            detail_data = detail.get("data") or detail.get("product") or {}
            variants = detail_data.get("variants") or []
            if variants:
                lines.append("  Phiên bản:")
                for v in variants[:4]:
                    color = v.get("color", "")
                    storage = v.get("storage", "")
                    label = " / ".join(filter(None, [color, storage]))
                    v_price = v.get("salePrice") or v.get("price") or 0
                    stock = v.get("stock", 0)
                    v_price_str = f"{int(v_price):,}".replace(",", ".") + "₫"
                    status = "còn hàng" if stock > 0 else "hết hàng"
                    lines.append(f"    + {label}: {v_price_str} ({status})")
    return "\n".join(lines)

def _format_orders(data: dict | None) -> str:
    if not data:
        return ""
    orders = data.get("orders") or data.get("data") or []
    if not orders:
        return "Bạn chưa có đơn hàng nào."
    lines = ["Đơn hàng gần đây:"]
    for o in orders[:5]:
        code      = o.get("orderCode", o.get("_id", ""))[:12]
        status    = o.get("status", "")
        total     = o.get("totalPrice", 0)
        total_str = f"{int(total):,}".replace(",", ".") + "₫"
        lines.append(f"- #{code}: {status} — {total_str}")
    return "\n".join(lines)

def _format_coupons(data: dict | None) -> str:
    if not data:
        return ""
    coupons = data.get("data") or []
    if not coupons:
        return "Hiện không có mã giảm giá nào đang áp dụng."
    lines = ["Mã giảm giá đang áp dụng:"]
    for c in coupons[:6]:
        code = c.get("code", "")
        value_str = f"{c['value']}%" if c.get("type") == "percent" else f"{int(c.get('value', 0)):,}".replace(",", ".") + "₫"
        min_order = c.get("minOrderValue") or 0
        min_str = f" cho đơn từ {int(min_order):,}".replace(",", ".") + "₫" if min_order else ""
        lines.append(f"- {code}: Giảm {value_str}{min_str}")
    return "\n".join(lines)

def _format_flash_sales(data: dict | None) -> str:
    if not data:
        return ""
    sales  = data.get("flashSales") or data.get("data") or []
    active = [s for s in sales if s.get("isActive")]
    if not active:
        return "Hiện không có flash sale nào đang chạy."
    lines = ["Flash sale đang diễn ra:"]
    for s in active[:3]:
        name = s.get("name", "Flash Sale")
        discount = s.get("discountPercent") or s.get("discountValue") or ""
        discount_str = f" — Giảm {discount}%" if discount else ""
        lines.append(f"- {name}{discount_str}")
    return "\n".join(lines)

async def handle_llm(req: ChatRequest) -> ChatResponse:
    """Chế độ LLM — dùng Ollama với model đã fine-tune."""
    sid     = req.session_id or f"anon-{uuid.uuid4()}"
    history = _session_history.setdefault(sid, [])

    if len(_session_history) > MAX_TRACKED_SESSIONS:
        oldest_sid = next(iter(_session_history))
        if oldest_sid != sid:
            _session_history.pop(oldest_sid, None)
            _last_shown_products.pop(oldest_sid, None)
            _rate_buckets.pop(oldest_sid, None)

    history.append({"role": "user", "content": req.text})

    tools_context = ""
    need = _needs_live_data(req.text)
    actions: list[dict] = []
    shown_products: list[dict] = []

    if _is_compare_request(req.text) and not _extract_compare_targets(req.text):
        cached = _last_shown_products.get(sid) or []
        if len(cached) >= 2:
            compare_products = cached[:3]
            tools_context = _format_products_detailed({"data": compare_products})
            ids = [p["_id"] for p in compare_products if p.get("_id")]
            if len(ids) >= 2:
                actions.append({
                    "label": "So sánh các sản phẩm này",
                    "type": "navigate",
                    "payload": f"/compare?ids={','.join(ids)}",
                })
            reply_text = await llm_client.chat(messages=[history[-1]], tools_context=tools_context)
            history.append({"role": "assistant", "content": reply_text})
            _session_history[sid] = history[-MAX_HISTORY:]
            return ChatResponse(text=reply_text, actions=actions, intent="compare_recent", confidence=1.0)

        reply_text = (
            "Bạn muốn so sánh những sản phẩm nào vậy? Ví dụ: \"so sánh iPhone 15 với "
            "Samsung Galaxy A55\" — mình sẽ lấy giá và thông số thật để so sánh giúp bạn nhé!"
        )
        history.append({"role": "assistant", "content": reply_text})
        _session_history[sid] = history[-MAX_HISTORY:]
        return ChatResponse(text=reply_text, actions=[], intent="compare_clarify", confidence=1.0)

    if need == "orders" and req.user_token:
        tools_context = _format_orders(await get_orders(req.user_token))
        actions.append({"label": "Xem đơn hàng", "type": "navigate", "payload": "/orders"})

    elif need == "wallet" and req.user_token:
        data = await get_wallet(req.user_token)
        if data:
            balance = data.get("data", {}).get("balance", 0)
            tools_context = f"Số dư ví: {int(balance):,}".replace(",", ".") + "₫"
        actions.append({"label": "Xem ví", "type": "navigate", "payload": "/profile?tab=wallet"})

    elif need == "points" and req.user_token:
        from actions import get_profile
        data = await get_profile(req.user_token)
        if data and data.get("success"):
            profile = data.get("data", {})
            points = int(profile.get("loyaltyPoints", 0) or 0)
            tier = profile.get("memberTier", "bronze")
            tools_context = f"Điểm thưởng hiện tại: {points} điểm. Hạng thành viên: {tier}."
        actions.append({"label": "Xem điểm thưởng", "type": "navigate", "payload": "/profile"})

    elif need == "flash_sales":
        tools_context = _format_flash_sales(await get_flash_sales())

    elif need == "coupons":
        from actions import get_active_coupons
        tools_context = _format_coupons(await get_active_coupons(req.user_token))
        actions.append({"label": "Xem mã giảm giá", "type": "navigate", "payload": "/profile"})

    elif need == "new_arrivals":
        from actions import get_products_filtered
        newest = await get_products_filtered(product_type="phone", sort="newest", limit=4)
        tools_context = _format_products_detailed(newest)
        shown_products = (newest.get("products") or newest.get("data") or []) if newest else []
        actions.append({"label": "Xem tất cả sản phẩm", "type": "navigate", "payload": "/products?sort=newest"})

    elif need == "bestsellers":
        from actions import get_products_filtered
        popular = await get_products_filtered(product_type="phone", sort="popular", limit=4)
        tools_context = _format_products_detailed(popular)
        shown_products = (popular.get("products") or popular.get("data") or []) if popular else []
        actions.append({"label": "Xem tất cả sản phẩm", "type": "navigate", "payload": "/products?sort=popular"})

    elif need == "top_rated":
        from actions import get_products_filtered
        top_rated = await get_products_filtered(product_type="phone", sort="rating", limit=4)
        tools_context = _format_products_detailed(top_rated)
        shown_products = (top_rated.get("products") or top_rated.get("data") or []) if top_rated else []
        actions.append({"label": "Xem tất cả sản phẩm", "type": "navigate", "payload": "/products?sort=rating"})

    elif need == "price_range":
        min_p, max_p = _extract_price_range(req.text)
        brand = _extract_brand(req.text)
        category = _extract_category(req.text)
        from actions import get_products_filtered
        norm_text = req.text.lower()
        is_phone_query = ("điện thoại" in norm_text) or bool(brand)
        product_type = "phone" if is_phone_query else None
        filtered = await get_products_filtered(
            brand=brand, category=category, product_type=product_type,
            min_price=min_p, max_price=max_p, sort="price_desc", limit=5,
        )
        tools_context = _format_products_detailed(filtered)
        shown_products = (filtered.get("products") or filtered.get("data") or []) if filtered else []
        actions.append({"label": "Xem tất cả sản phẩm", "type": "navigate", "payload": "/products?sort=price_desc"})

    elif need == "search":
        category = _extract_category(req.text)
        matched_products: list[dict] = []
        is_compare = _is_compare_request(req.text)
        compare_targets = _extract_compare_targets(req.text) if is_compare else None
        if compare_targets:
            for target_query in compare_targets:
                found_data = await search_products(target_query, limit=3)
                found = (found_data.get("products") or found_data.get("data") or []) if found_data else []
                found = filter_exact_match(found, target_query)
                if found:
                    matched_products.append(found[0])
            tools_context = _format_products_detailed({"data": matched_products})
        elif category:
            from actions import get_products_filtered
            search_data = await get_products_filtered(category=category, limit=4)
            tools_context = _format_products_detailed(search_data)
            matched_products = (search_data.get("products") or search_data.get("data") or []) if search_data else []
        elif _is_generic_charger_query(req.text):
            from actions import get_products_filtered
            search_data = await get_products_filtered(categories=GENERIC_CHARGER_CATEGORIES, sort="popular", limit=4)
            tools_context = _format_products_detailed(search_data)
            matched_products = (search_data.get("products") or search_data.get("data") or []) if search_data else []
        elif _is_generic_accessory_query(req.text):
            from actions import get_products_filtered
            search_data = await get_products_filtered(product_type="accessory", sort="popular", limit=4)
            tools_context = _format_products_detailed(search_data)
            matched_products = (search_data.get("products") or search_data.get("data") or []) if search_data else []
        else:
            query = _extract_search_query(req.text)
            if query:
                search_data = await search_products(query, limit=4)
                detail = None
                matched_products = (search_data.get("products") or search_data.get("data") or []) if search_data else []
                matched_products = filter_exact_match(matched_products, query)

                if not matched_products:
                    brand = _extract_brand(req.text)
                    if brand:
                        from actions import get_products_filtered
                        brand_data = await get_products_filtered(brand=brand, product_type="phone", sort="popular", limit=4)
                        matched_products = (brand_data.get("products") or brand_data.get("data") or []) if brand_data else []

                search_data = {"data": matched_products}
                if matched_products and matched_products[0].get("slug"):
                    detail = await get_product_detail(matched_products[0]["slug"])
                tools_context = _format_products_detailed(search_data, detail)
            else:
                from actions import get_products_filtered
                featured = await get_products_filtered(product_type="phone", sort="popular", limit=4)
                tools_context = _format_products_detailed(featured)
        actions.append({"label": "Xem tất cả sản phẩm", "type": "navigate", "payload": "/products"})

        if _is_compare_request(req.text) and len(matched_products) >= 2:
            ids = [p["_id"] for p in matched_products[:3] if p.get("_id")]
            if len(ids) >= 2:
                actions.append({
                    "label": "So sánh các sản phẩm này",
                    "type": "navigate",
                    "payload": f"/compare?ids={','.join(ids)}",
                })
        shown_products = matched_products

    if shown_products:
        _last_shown_products[sid] = shown_products[:5]

    if need is not None and not tools_context:
        tools_context = "Không tìm thấy sản phẩm/dữ liệu nào phù hợp với yêu cầu này trong hệ thống."

    llm_messages = [history[-1]] if need is not None else history
    reply_text = await llm_client.chat(messages=llm_messages, tools_context=tools_context)

    history.append({"role": "assistant", "content": reply_text})
    _session_history[sid] = history[-MAX_HISTORY:]

    return ChatResponse(text=reply_text, actions=actions, intent="llm", confidence=1.0)

@app.get("/health")
async def health():
    ollama_ok = await llm_client.is_available() if BOT_MODE == "llm" else None
    return {
        "status": "ok",
        "service": "PhoneStore ChatBot",
        "version": "3.1.0",
        "mode": BOT_MODE,
        "ollama_available": ollama_ok,
    }

@app.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, request: Request):
    if INTERNAL_API_KEY and request.headers.get("x-internal-key") != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized")

    if not req.text or not req.text.strip():
        return ChatResponse(
            text="Bạn cần nhập nội dung tin nhắn.",
            actions=[],
            intent="empty",
            confidence=0,
        )

    if len(req.text) > MAX_TEXT_LENGTH:
        return ChatResponse(
            text=f"Nội dung quá dài (tối đa {MAX_TEXT_LENGTH} ký tự), vui lòng rút ngắn lại.",
            actions=[],
            intent="too_long",
            confidence=0,
        )

    rate_key = req.session_id or (request.client.host if request.client else "unknown")
    if not _check_rate_limit(rate_key):
        return ChatResponse(
            text="Bạn đang gửi tin nhắn quá nhanh, vui lòng thử lại sau ít phút.",
            actions=[],
            intent="rate_limited",
            confidence=0,
        )

    if BOT_MODE == "llm" and await llm_client.is_available():
        return await handle_llm(req)

    return await handle_keyword(req)

if __name__ == "__main__":
    print(f"Starting PhoneStore Bot v3.1 [{BOT_MODE.upper()} mode]")
    if BOT_MODE == "llm":
        print(f"  Ollama: {llm_client.OLLAMA_URL}  Model: {llm_client.OLLAMA_MODEL}")
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)

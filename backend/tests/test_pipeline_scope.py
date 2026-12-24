from app.pipeline import RawPost, is_danang_post


def post(source_name: str, text: str) -> RawPost:
    return RawPost(source_name=source_name, url="https://example.com/listing", text=text)


def test_accepts_post_with_danang_district():
    assert is_danang_post(post("Nguồn tổng hợp", "Cho thuê phòng trọ tại quận Hải Châu, giá 3 triệu đồng."))


def test_accepts_post_from_explicitly_danang_scoped_source():
    assert is_danang_post(post("Mogi Đà Nẵng", "Cho thuê studio đầy đủ nội thất, giá 4 triệu đồng."))


def test_rejects_explicit_out_of_scope_city_even_from_danang_source():
    assert not is_danang_post(post("Mogi Đà Nẵng", "Cho thuê phòng trọ Quận 1, TP Hồ Chí Minh, giá 4 triệu đồng."))


def test_blocks_real_estate_land_sale_and_quang_ngai_before_calling_muse_llm(monkeypatch):
    from app import pipeline
    from app.db import SessionLocal
    from app.ml_classifier import classify_post

    land_sale_text = (
        "Giá 1,22 tỷ Ngày 22/11/2026 Lô lớn 156m2 mặt tiền đường rộng 25m khu dvhh vsip quảng ngãi. "
        "Huyện Sơn Tịnh, Quảng Ngãi Cần bán đất ở, thổ cư diện tích 156m2 (6m x 26m) sổ hồng. "
        "Có 1 phòng khách, 3 phòng ngủ, 2 phòng tắm. Giá 2,29 tỷ. Liên hệ số 0934192309."
    )

    # 1. ML CPU chặn ngay tin bán đất / sổ hồng / giá tỷ đồng (<1ms)
    cls = classify_post(land_sale_text)
    assert cls["is_rental"] is False

    # 2. Bộ lọc địa lý cũng chặn Quảng Ngãi kể cả khi nguồn gắn nhãn Đà Nẵng
    raw = post("BĐS Nhà Phố Đà Nẵng", land_sale_text)
    assert not is_danang_post(raw)

    # 3. Tuyệt đối KHÔNG gọi extract() / Muse-Spark LLM với tin mua bán nhà đất
    llm_called = []
    monkeypatch.setattr(pipeline, "extract", lambda txt: llm_called.append(txt))
    with SessionLocal() as db:
        res = pipeline.process_raw(db, raw)
    assert res["status"] == "rejected"
    assert llm_called == []



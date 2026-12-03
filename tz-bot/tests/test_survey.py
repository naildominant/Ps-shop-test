"""Ветвление вопросов, «Назад», правка с экрана проверки, телефон."""
import pytest

from questions import BOT_TYPE_QID, BRANCHES, FINAL, NAME_QID, PHONE_QID
from survey import (
    REVIEW,
    Progress,
    advance,
    back,
    branch_for_choice,
    can_go_back,
    flow,
    normalize_phone,
    position,
    start,
    start_edit,
    total,
)


def walk(branch: str) -> list[str]:
    """Пройти анкету подряд до экрана проверки."""
    p, seen = start(), []
    answered: set[str] = set()
    while p.current != REVIEW:
        seen.append(p.current)
        answered.add(p.current)
        p = advance(p, branch, answered)
    return seen


@pytest.mark.parametrize("branch", [b.code for b in BRANCHES])
def test_each_branch_has_15_to_20_questions(branch):
    ids = walk(branch)
    assert 15 <= len(ids) <= 20
    assert ids == flow(branch)
    branch_qs = next(b for b in BRANCHES if b.code == branch).questions
    assert 5 <= len(branch_qs) <= 7
    assert [q.id for q in branch_qs] == ids[10:10 + len(branch_qs)]


def test_branches_do_not_mix():
    assert "dl_pay" in flow("delivery") and "dl_pay" not in flow("shop")
    assert "sh_pay" in flow("shop") and "sh_pay" not in flow("delivery")


def test_branch_choice_from_button_label():
    for b in BRANCHES:
        assert branch_for_choice(b.label) == b.code
    assert branch_for_choice("что-то своё") == "other"


def test_progress_numbers():
    assert position(NAME_QID, None) == (1, 20)
    assert position(BOT_TYPE_QID, None) == (5, 20)
    assert position(FINAL[0].id, "delivery") == (16, 20)
    assert position(FINAL[0].id, None) == (16, 20)   # до выбора типа тоже 20
    assert total("delivery") == 20


def test_back_returns_previous_and_first_has_no_back():
    p = start()
    assert not can_go_back(p, None)
    p = advance(p, None, {NAME_QID})
    assert p.current == PHONE_QID and can_go_back(p, None)
    p = back(p, None)
    assert p.current == NAME_QID and p.history == []


def test_back_skips_questions_of_old_branch():
    ids = flow("delivery")
    p = Progress(ids[12], ids[:12])            # внутри ветки «Доставка»
    p = Progress("deadline", [*ids[:15]])      # дошли до финала
    p.history = [*ids[:10], "sh_size", "sh_fill"]  # история из другой ветки
    p = back(p, "delivery")
    assert p.current == ids[9]                 # пропустили вопросы магазина


def test_edit_mode_returns_to_review():
    ids = flow("shop")
    p = Progress(REVIEW, ids)
    p = start_edit(p, "budget")
    assert p.current == "budget" and p.edit_mode
    p = advance(p, "shop", set(ids))
    assert p.current == REVIEW and not p.edit_mode
    p = start_edit(p, "goal")
    assert back(p, "shop").current == REVIEW


def test_edit_bot_type_walks_new_branch_then_review():
    shop = flow("shop")
    p = start_edit(Progress(REVIEW, shop), BOT_TYPE_QID)
    answered = set(shop)
    p = advance(p, "booking", answered)       # сменили тип на «Запись»
    walked = []
    while p.current != REVIEW:
        walked.append(p.current)
        answered.add(p.current)
        p = advance(p, "booking", answered)
    assert walked == [q.id for q in next(b for b in BRANCHES if b.code == "booking").questions]


@pytest.mark.parametrize("raw,expected", [
    ("+998 90 123-45-67", "+998901234567"),
    ("998901234567", "+998901234567"),
    ("90 123 45 67", "+998901234567"),
    ("+7 (916) 123-45-67", "+79161234567"),
    ("12345", None),
    ("телефон", None),
    ("", None),
])
def test_phone(raw, expected):
    assert normalize_phone(raw) == expected

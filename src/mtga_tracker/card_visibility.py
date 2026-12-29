"""Apply Arena visibility before lookup, snapshot inheritance or rendering."""

_FACE = {
    "grpId",
    "otherFaceGrpId",
    "otherSideGrpId",
    "nameId",
    "overlayGrpId",
    "objectSourceGrpId",
    "cardTypes",
    "subtypes",
    "superTypes",
    "uniqueAbilities",
    "abilities",
    "name",
    "power",
    "toughness",
    "color",
}


def visible_object(obj, seat):
    if not obj:
        return obj
    visibility = obj.get("visibility")
    viewers = obj.get("viewers")
    permitted = seat in (1, 2) and (
        seat in viewers if isinstance(viewers, list) else obj.get("ownerSeatId") == seat
    )
    if (
        visibility == "Visibility_Hidden"
        or (visibility == "Visibility_Private" and not permitted)
        or (obj.get("isFacedown") and not (visibility == "Visibility_Private" and permitted))
        or (
            isinstance(viewers, list)
            and viewers
            and not permitted
            and visibility != "Visibility_Public"
        )
    ):
        return {k: v for k, v in obj.items() if k not in _FACE}
    return obj

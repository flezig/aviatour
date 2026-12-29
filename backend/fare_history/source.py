"""A single, fixed search contract. Ignore links, partner IDs, ratings and longer-trip hints."""
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo
import re

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from app.catalog import BY_IATA


MSK = ZoneInfo("Europe/Moscow")
# Same city searches as the original experiment. ALL is for selection tests only.
PANEL = {
    "MOW": "LED AER KGD KUF KZN MCX MRV MSQ SVX UFA".split(),
    "LED": "MOW AER KGD KUF KZN MCX MRV MSQ SVX UFA".split(),
    "SVX": "MOW LED AER KGD KUF KZN MCX MRV OVB UFA".split(),
}
ROUTES = tuple(f"{origin}-{city}" for origin in PANEL for city in ["ALL", *PANEL[origin]])


def parameters(route: str, month: str) -> dict[str, str]:
    if route not in ROUTES:
        raise ValueError("Маршрут вне панели")
    if not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", month):
        raise ValueError("Месяц в формате ГГГГ-ММ")
    origin, city = route.split("-")
    airports = {"MOW": "SVO"}
    params = {"from": airports.get(origin, origin), "fc": origin}
    if city != "ALL":
        params.update(to=airports.get(city, city), tc=city)
    return dict(params, month=month, weekend="0")


Stops = Annotated[int, Field(ge=0, le=50)]


class Fare(BaseModel):
    # Explicit allowlist, including every field written to the private archive.
    model_config = ConfigDict(strict=True, frozen=True)
    origin_city_code: str
    city_code: str
    origin_airport: str
    destination_airport: str
    departure_at: AwareDatetime
    return_at: AwareDatetime
    transfers: Stops | None
    return_transfers: Stops | None
    price_minor: int = Field(gt=0, lt=10**12)
    received_at: AwareDatetime
    airline: str | None = Field(default=None, pattern=r"^[A-Z0-9]{2,3}$")
    flight_number: str | None = Field(default=None, pattern=r"^[A-Za-z0-9 -]{1,12}$")
    expires_at: AwareDatetime | None = None
    availability: Literal["available", "unknown", "unavailable"] | None = None
    duration_to: int | None = Field(default=None, ge=0)

    @property
    def id(self) -> str:
        # Tie-break as in the original experiment. Not used to match prices across days.
        return f"{self.city_code}-{self.departure_at.isoformat()}-{self.return_at.isoformat()}-{self.price_minor}"


class _Incoming(Fare):
    source: Literal["LIVE"]
    currency: Literal["RUB"]


class _Response(BaseModel):
    model_config = ConfigDict(strict=True)
    offers: list[_Incoming]
    received_at: AwareDatetime
    incomplete: bool
    warnings: list[str] = Field(default_factory=list)


@dataclass(frozen=True)
class Snapshot:
    route: str
    month: str
    received: datetime
    incomplete: bool
    excluded: int
    fares: tuple[Fare, ...]

    @property
    def day(self) -> date:
        return self.received.astimezone(MSK).date()


def _airport(code: str, city: str) -> ZoneInfo:
    item = BY_IATA.get(code)
    if not item or item["city_code"] != city or not item.get("timezone"):
        raise ValueError("Аэропорт не соответствует городу")
    return ZoneInfo(item["timezone"])


def parse(route: str, month: str, raw: bytes, *, now: datetime) -> Snapshot:
    params = parameters(route, month)
    try:
        response = _Response.model_validate_json(raw)
    except ValidationError:
        # Never echo third-party input (including tokens in URLs) into logs.
        raise ValueError("Неожиданный формат ответа LIVE в рублях") from None
    if now.utcoffset() is None:
        raise ValueError("Для времени проверки нужен часовой пояс")
    stamp = response.received_at.astimezone(UTC)
    if stamp > now.astimezone(UTC):
        raise ValueError("Ответ датирован будущим")
    fares = set()
    for item in response.offers:
        if item.origin_city_code != params["fc"] or item.city_code != params.get("tc", item.city_code):
            raise ValueError("Ответ для другого маршрута")
        dep = item.departure_at.astimezone(_airport(item.origin_airport, item.origin_city_code))
        ret = item.return_at.astimezone(_airport(item.destination_airport, item.city_code))
        if dep.strftime("%Y-%m") != month or ret.astimezone(UTC) <= dep.astimezone(UTC):
            raise ValueError("Даты не соответствуют поиску")
        received = item.received_at.astimezone(UTC)
        if not timedelta() <= stamp - received <= timedelta(hours=1):
            raise ValueError("Время предложения не соответствует ответу")
        if (item.availability == "unavailable" or dep <= stamp
                or (item.expires_at is not None and item.expires_at <= stamp)):
            continue
        fares.add(Fare(**item.model_dump(exclude={"source", "currency", "departure_at", "return_at", "received_at"}),
                       departure_at=dep, return_at=ret, received_at=received))
    # A cached quote from yesterday must not create today's observation.
    oldest = min((f.received_at for f in fares), default=stamp)
    mixed = oldest.astimezone(MSK).date() != stamp.astimezone(MSK).date()
    return Snapshot(route, month, stamp, response.incomplete or bool(response.warnings) or mixed,
                    len(response.offers) - len(fares), tuple(sorted(fares, key=lambda f: f.model_dump_json())))

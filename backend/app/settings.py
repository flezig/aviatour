import os
from dataclasses import dataclass, field
from dotenv import load_dotenv
load_dotenv()

@dataclass
class Settings:
    token: str = ''
    market: str = 'ru'
    marker: str = ''
    trs: str = ''
    ttl: int = 900
    capacity: int = 200
    pages: int = 10
    timeout: float = 20
    rate: int = 10
    partner_links_file: str = ''
    rating_data_file: str = ''
    gpm_key: str = ''
    amadeus_client_id: str = ''
    amadeus_client_secret: str = ''
    static_maps_key: str = field(default='', repr=False)
    static_maps_domain: str = ''

    @classmethod
    def env(cls):
        return cls(amadeus_client_id=os.getenv('AMADEUS_CLIENT_ID', ''), amadeus_client_secret=os.getenv('AMADEUS_CLIENT_SECRET', ''), rating_data_file=os.getenv('RATING_DATA_FILE', ''), gpm_key=os.getenv('GPM_API_KEY', ''), token=os.getenv('TRAVELPAYOUTS_API_TOKEN', ''), market=os.getenv('TRAVELPAYOUTS_MARKET', 'ru') or 'ru', marker=os.getenv('TRAVELPAYOUTS_MARKER', '').strip(), trs=os.getenv('TRAVELPAYOUTS_TRS', '').strip(),
            ttl=max(1, int(os.getenv('CACHE_TTL_SECONDS', '900'))), capacity=max(1, int(os.getenv('CACHE_MAX_ENTRIES', '200'))),
            pages=max(1, min(10, int(os.getenv('SEARCH_MAX_PAGES', '10')))), timeout=max(.1, min(20, float(os.getenv('SEARCH_TIMEOUT_SECONDS', '20')))),
            rate=max(1, int(os.getenv('RATE_LIMIT_REQUESTS_PER_MINUTE', '10'))), partner_links_file=os.getenv('PARTNER_LINKS_FILE', ''),
            static_maps_key=os.getenv('YANDEX_STATIC_MAPS_KEY', '').strip(),
            static_maps_domain=(os.getenv('YANDEX_STATIC_MAPS_DOMAIN') or os.getenv('VERCEL_PROJECT_PRODUCTION_URL', '')).strip())

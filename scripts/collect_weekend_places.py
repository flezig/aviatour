"""Collect Wikivoyage candidates for review, never infer opening hours."""
import argparse
import json
from datetime import date
from html.parser import HTMLParser
from urllib.parse import quote

import httpx


class Listings(HTMLParser):
    def __init__(self):
        super().__init__()
        self.group = None
        self.names = {}
        self.depth = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get('class', '').split()
        if 'vcard' in classes:
            self.group = attrs.get('data-group')
        if tag == 'span':
            if self.depth:
                self.depth += 1
            elif 'listing-name' in classes and self.group in ('see', 'do'):
                self.depth = 1
                self.parts = []

    def handle_data(self, data):
        if self.depth:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'span' and self.depth:
            self.depth -= 1
            if not self.depth:
                name = ' '.join(''.join(self.parts).split())
                if name:
                    self.names[name.casefold()] = dict(name=name, group=self.group)
                self.group = None


def collect(page):
    url = 'https://ru.wikivoyage.org/wiki/' + quote(page.replace(' ', '_'))
    response = httpx.get(url, headers={'User-Agent': 'Aviatour/1.0 (https://github.com/flezig/aviatour)'},
                         timeout=30, follow_redirects=True)
    response.raise_for_status()
    parser = Listings()
    parser.feed(response.text)
    if not parser.names:
        raise ValueError('Check page or markup, no candidates')
    return dict(source=url, retrieved=date.today().isoformat(), candidates=list(parser.names.values()))


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('page')
    print(json.dumps(collect(args.parse_args().page), ensure_ascii=False, indent=2))

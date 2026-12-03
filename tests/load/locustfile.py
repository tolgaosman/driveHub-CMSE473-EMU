"""
DriveHub B2B Auction & REST Load Test Suite (Locust)
SRS NFR-PERF1..PERF4, REQ-7.2..7.6

Usage (headless 50 concurrent dealers for 20s):
  locust -f tests/load/locustfile.py --headless -u 50 -r 10 -t 20s --host http://127.0.0.1:8000
"""

from __future__ import annotations

import random
import uuid
from locust import HttpUser, between, task

DEALER_ACCOUNTS = [
    ("mehmet.d@girnemotors.com", "password123"),
    ("selim@magusacars.com", "password123"),
    ("hasan@guzelyurtauto.com", "password123"),
]


class VerifiedDealerUser(HttpUser):
    wait_time = between(0.2, 0.8)
    token: str = ""
    live_auction_id: str = "auc-live-golf"

    def on_start(self) -> None:
        email, password = random.choice(DEALER_ACCOUNTS)
        with self.client.post(
            "/api/auth/login",
            json={"email": email, "password": password},
            name="POST /api/auth/login",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                self.token = resp.json().get("token", "")
                resp.success()
            else:
                resp.failure(f"Login failed ({resp.status_code})")

    @property
    def auth_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    @task(4)
    def list_auctions(self) -> None:
        with self.client.get(
            "/api/auctions",
            headers=self.auth_headers,
            name="GET /api/auctions",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                auctions = resp.json().get("auctions", [])
                if auctions:
                    self.live_auction_id = auctions[0]["auction"]["id"]
                resp.success()
            else:
                resp.failure(f"Auctions fetch failed ({resp.status_code})")

    @task(2)
    def browse_inventory(self) -> None:
        self.client.get(
            "/api/vehicles",
            headers=self.auth_headers,
            name="GET /api/vehicles",
        )

    @task(2)
    def place_competitive_or_race_bid(self) -> None:
        if not self.token:
            return
        resp_list = self.client.get(
            "/api/auctions",
            headers=self.auth_headers,
            name="GET /api/auctions (pre-bid)",
        )
        if resp_list.status_code != 200:
            return
        auctions = resp_list.json().get("auctions", [])
        live = [a["auction"] for a in auctions if a["auction"]["status"] in ("LIVE", "EXTENDED")]
        if not live:
            return
        target = live[0]
        next_amount = int(target["highestBid"]) + int(target["minIncrement"])

        with self.client.post(
            f"/api/auctions/{target['id']}/bids",
            headers=self.auth_headers,
            json={
                "amount": next_amount,
                "clientRequestId": f"locust-{uuid.uuid4()}",
            },
            name="POST /api/auctions/{id}/bids",
            catch_response=True,
        ) as bid_resp:
            # Both 200 (ACCEPTED) and 409 (atomic rejection of race loser) are valid SRS outcomes!
            if bid_resp.status_code in (200, 409):
                bid_resp.success()
            else:
                bid_resp.failure(f"Unexpected status {bid_resp.status_code}")

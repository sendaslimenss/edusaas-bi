from unittest.mock import MagicMock, patch
import httpx
import pytest
import app.services.email_service as email_mod
from app.services.email_service import (
    EmailDeliveryError,
    GOOGLE_TOKEN_URL,
    GMAIL_SEND_URL,
    send_school_admin_credentials_email,
    send_super_admin_registration_alert,
)


class DummyResult:
    def __init__(self, first_val=None):
        self._first = first_val

    def first(self):
        return self._first


class DummyDB:
    def __init__(self, already_sent=False):
        self.already_sent = already_sent
        self.logged = []
        self.commits = 0

    def execute(self, statement, params=None):
        sql = str(statement)
        if "SELECT provider_message_id" in sql:
            return DummyResult(("gmail_msg_existing_001",) if self.already_sent else None)
        if "INSERT INTO email_delivery_logs" in sql:
            self.logged.append(params)
        return DummyResult(None)

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass


def _make_httpx_response(status_code: int, json_body: dict) -> MagicMock:
    resp = MagicMock(spec=httpx.Response)
    resp.status_code = status_code
    resp.content = b"{}"
    resp.json.return_value = json_body
    return resp


@pytest.fixture(autouse=True)
def reset_token_cache():
    email_mod._TOKEN_CACHE["access_token"] = ""
    email_mod._TOKEN_CACHE["expires_at"] = 0.0
    yield
    email_mod._TOKEN_CACHE["access_token"] = ""
    email_mod._TOKEN_CACHE["expires_at"] = 0.0


@pytest.fixture
def gmail_oauth_env(monkeypatch):
    monkeypatch.setenv("GMAIL_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("GMAIL_CLIENT_SECRET", "super_secret_client_key_999")
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", "1//0g_super_secret_refresh_token_888")
    monkeypatch.setenv("MAIL_FROM_ADDRESS", "sendaslimenss@gmail.com")
    monkeypatch.setenv("MAIL_FROM_NAME", "ACEDA Enterprise")
    monkeypatch.setenv("FRONTEND_URL", "https://edusaas-bi.vercel.app")
    monkeypatch.setenv("SUPER_ADMIN_EMAIL", "sendaslimenss@gmail.com")


def test_send_welcome_email_oauth2_success(gmail_oauth_env):
    db = DummyDB()
    token_resp = _make_httpx_response(200, {"access_token": "ya29.valid_access_token", "expires_in": 3599})
    send_resp = _make_httpx_response(200, {"id": "18f9a1b2c3d4e5f6"})

    mock_client = MagicMock()
    mock_client.post.side_effect = [token_resp, send_resp]
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_client

    with patch("httpx.Client", return_value=mock_cm):
        msg_id = send_school_admin_credentials_email(
            db,
            request_id=42,
            school_name="Lycée Pilote Carthage",
            tenant_uuid="11111111-2222-3333-4444-555555555555",
            admin_name="Sami Ben Ali",
            admin_email="sami.director@gmail.com",
            username="sami.carthage",
            activation_token="tok_secure_1234567890abcdef",
        )

    assert msg_id == "18f9a1b2c3d4e5f6"
    assert mock_client.post.call_count == 2
    assert mock_client.post.call_args_list[0].args[0] == GOOGLE_TOKEN_URL
    assert mock_client.post.call_args_list[1].args[0] == GMAIL_SEND_URL
    assert db.logged[-1]["st"] == "SENT"
    assert db.logged[-1]["mid"] == "18f9a1b2c3d4e5f6"
    assert "super_secret_client_key_999" not in str(db.logged)
    assert "1//0g_super_secret_refresh_token_888" not in str(db.logged)


def test_missing_oauth_config_fails_fast(monkeypatch):
    monkeypatch.delenv("GMAIL_CLIENT_ID", raising=False)
    monkeypatch.delenv("GMAIL_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("GMAIL_REFRESH_TOKEN", raising=False)
    db = DummyDB()

    with patch("httpx.Client") as client_cls:
        with pytest.raises(EmailDeliveryError) as exc_info:
            send_super_admin_registration_alert(
                db,
                {"id": 10, "school_name": "École Test", "admin_email": "dir@test.tn"},
            )

    client_cls.assert_not_called()
    assert "Configuration Gmail API incomplète" in str(exc_info.value)
    assert db.logged[-1]["st"] == "FAILED"


def test_invalid_recipient_fails_before_http_call(gmail_oauth_env):
    db = DummyDB()
    with patch("httpx.Client") as client_cls:
        with pytest.raises(EmailDeliveryError):
            send_school_admin_credentials_email(
                db,
                request_id=43,
                school_name="Test School",
                tenant_uuid="11111111-2222-3333-4444-555555555555",
                admin_name="Admin",
                admin_email="not-an-email",
                username="admin_test",
                activation_token="tok_secure_1234567890abcdef",
            )
    client_cls.assert_not_called()
    assert db.logged[-1]["st"] == "FAILED"


def test_oauth_token_exchange_failure_masks_secrets(gmail_oauth_env):
    db = DummyDB()
    bad_token_resp = _make_httpx_response(
        400,
        {
            "error": "invalid_grant",
            "error_description": "Token expired for super_secret_client_key_999 / 1//0g_super_secret_refresh_token_888",
        },
    )
    mock_client = MagicMock()
    mock_client.post.return_value = bad_token_resp
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_client

    with patch("httpx.Client", return_value=mock_cm):
        with pytest.raises(EmailDeliveryError) as exc_info:
            send_school_admin_credentials_email(
                db,
                request_id=44,
                school_name="Test School",
                tenant_uuid="11111111-2222-3333-4444-555555555555",
                admin_name="Admin",
                admin_email="director@gmail.com",
                username="admin_test",
                activation_token="tok_secure_1234567890abcdef",
            )

    err_msg = str(exc_info.value)
    assert "invalid_grant" in err_msg
    assert "super_secret_client_key_999" not in err_msg
    assert "1//0g_super_secret_refresh_token_888" not in err_msg
    assert db.logged[-1]["st"] == "FAILED"


def test_expired_access_token_401_triggers_automatic_refresh(gmail_oauth_env):
    db = DummyDB()
    email_mod._TOKEN_CACHE["access_token"] = "ya29.expired_cached_token"
    email_mod._TOKEN_CACHE["expires_at"] = 9999999999.0

    expired_send_resp = _make_httpx_response(401, {"error": {"message": "Invalid Credentials"}})
    new_token_resp = _make_httpx_response(200, {"access_token": "ya29.fresh_access_token", "expires_in": 3599})
    ok_send_resp = _make_httpx_response(200, {"id": "18f9refreshed999"})

    mock_client = MagicMock()
    mock_client.post.side_effect = [expired_send_resp, new_token_resp, ok_send_resp]
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_client

    with patch("httpx.Client", return_value=mock_cm):
        msg_id = send_school_admin_credentials_email(
            db,
            request_id=46,
            school_name="Test School",
            tenant_uuid="11111111-2222-3333-4444-555555555555",
            admin_name="Admin",
            admin_email="director@gmail.com",
            username="admin_test",
            activation_token="tok_secure_1234567890abcdef",
        )

    assert msg_id == "18f9refreshed999"
    assert mock_client.post.call_count == 3
    assert db.logged[-1]["st"] == "SENT"


def test_duplicate_email_prevented_for_same_request(gmail_oauth_env):
    db = DummyDB(already_sent=True)
    with patch("httpx.Client") as client_cls:
        msg_id = send_school_admin_credentials_email(
            db,
            request_id=45,
            school_name="Test School",
            tenant_uuid="11111111-2222-3333-4444-555555555555",
            admin_name="Admin",
            admin_email="director@gmail.com",
            username="admin_test",
            activation_token="tok_secure_1234567890abcdef",
        )
    client_cls.assert_not_called()
    assert msg_id == "gmail_msg_existing_001"
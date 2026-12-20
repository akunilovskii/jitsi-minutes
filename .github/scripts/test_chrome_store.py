import io
import json
import os
import unittest
import zipfile
from unittest.mock import patch

import chrome_store as store


class StoreTests(unittest.TestCase):
    def test_package_version_and_client(self):
        files = {"manifest.json": b'{"version":"0.9.4","oauth2":{}}', "room.js": b"test"}
        client = "397087022498-example.apps.googleusercontent.com"
        data = store.package(files, "0.9.5", client)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertEqual(sorted(archive.namelist()), sorted(files))
            manifest = json.loads(archive.read("manifest.json"))
            self.assertEqual(manifest["version"], "0.9.5")
            self.assertEqual(manifest["oauth2"]["client_id"], client)
        self.assertEqual(store.next_version("0.9.4", "0.9.9"), "0.9.10")
        self.assertEqual(store.next_version("1.0.0", "0.9.9"), "1.0.0")
        with self.assertRaises(ValueError):
            store.package(files, "0.9.5", "placeholder")

    @patch("chrome_store.time.sleep")
    @patch("chrome_store.api")
    def test_async_upload_then_submit(self, api, sleep):
        api.side_effect = [{"uploadState": "IN_PROGRESS"}, {"lastAsyncUploadState": "SUCCEEDED"},
                           {"state": "PENDING_REVIEW"}]
        store.submit(b"zip", "0.9.5")
        self.assertEqual([call.args[0] for call in api.call_args_list], ["upload", "fetchStatus", "publish"])
        api.side_effect = [{"uploadState": "FAILED"}]
        with self.assertRaises(RuntimeError):
            store.submit(b"zip", "0.9.5")

    @patch("chrome_store.submit")
    @patch("chrome_store.api")
    @patch("chrome_store.sources")
    @patch("chrome_store.git", return_value=b"cws-submitted/0.9.4")
    def test_scheduled_changes_only(self, git, sources, api, submit):
        previous = {"manifest.json": b'{"version":"0.9.4","oauth2":{}}'}
        current = dict(previous)
        sources.side_effect = lambda ref: current if ref == "HEAD" else previous
        status = {"itemId": store.ITEM, "publishedItemRevisionStatus": {
            "state": "PUBLISHED", "distributionChannels": [{"crxVersion": "0.9.4"}]}}
        api.return_value = status
        with patch.dict(os.environ, CLIENT_ID="397087022498-example.apps.googleusercontent.com",
                        GITHUB_OUTPUT=os.devnull, GITHUB_EVENT_NAME="schedule"):
            store.main()
            current["room.js"] = b"changed"
            status["submittedItemRevisionStatus"] = {"state": "PENDING_REVIEW"}
            store.main()
            del status["submittedItemRevisionStatus"]
            with patch.dict(os.environ, GITHUB_EVENT_NAME="workflow_dispatch"):
                store.main()
                with patch.dict(os.environ, SUBMIT_VERSION="0.9.6"):
                    with self.assertRaises(RuntimeError):
                        store.main()
                submit.assert_not_called()
                with patch.dict(os.environ, SUBMIT_VERSION="0.9.5"):
                    store.main()
                    submit.assert_called_once()
                    submit.reset_mock()
            store.main()
            submit.assert_called_once()
            self.assertEqual(submit.call_args.args[1], "0.9.5")

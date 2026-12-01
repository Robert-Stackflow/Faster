/* Copyright (C) 2026 aria2-next contributors. GPL-2.0-or-later. */
#pragma once

#include "core/Gid.h"
#include "state/Sqlite.h"

#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace aria2 {

class Engine;

using ByteRanges = std::vector<std::pair<int64_t, int64_t>>; // [begin, end)

// Resume record of one HTTP, FTP or SFTP download. Its presence marks the output
// file as created by this engine.
struct TransferRecord {
  Gid gid = 0;
  std::string uri;
  std::string path;
  std::string etag;
  std::string lastModified;
  int64_t totalLength = -1;
  ByteRanges completed;
  std::string finalUrl;
  bool verifiedRefresh = false;
  std::string partialPath;

  bool operator==(const TransferRecord&) const = default;
};

std::string encodeRanges(const ByteRanges& ranges);
std::optional<ByteRanges> decodeRanges(std::string_view text);

// Engine state below --state-dir:
//   stream/state.db      HTTP, FTP and SFTP resume records
//   bittorrent/          libtorrent session and resume data
//   ed2k/state.db        ED2K identity, credits and part files
//   media/               HLS/DASH task state
class StateStore {
public:
  explicit StateStore(Engine& engine);

  // Absolute directory for one protocol; created on demand.
  std::string directory(std::string_view protocol) const;

  std::optional<TransferRecord> loadTransfer(Gid gid);
  void saveTransfer(const TransferRecord& record);
  void removeTransfer(Gid gid);
  // Hands the record of the unfinished file at `path`, saved by another task,
  // over to `gid`, which continues that file.
  std::optional<TransferRecord> claimTransfer(const std::string& path, Gid gid);
  // The record another task saved for `path`, left where it is.
  std::optional<TransferRecord> findTransfer(const std::string& path, Gid gid);

private:
  std::optional<Gid> transferOwner(const std::string& path, Gid gid);
  sqlite::Database& transfers();
  void forgetDeletedFiles();

  std::string root_;
  std::optional<sqlite::Database> transfers_;
};

std::string defaultStateDirectory();

} // namespace aria2

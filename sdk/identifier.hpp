bool identifier(const std::string &s) {
    auto start=[](char c){return (c>='a' && c<='z') || (c>='A' && c<='Z') || c=='_';};
    return !s.empty() && s.size()<=127 && start(s.front()) &&
        std::all_of(s.begin(),s.end(),[&](char c){return start(c) || (c>='0' && c<='9');});
}
